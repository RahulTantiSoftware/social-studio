#!/usr/bin/env python3
"""
Social Studio — Universal Google Colab Ultra (NVIDIA L4 24GB) GPU Queue Worker.

Runs inside Google Colab Pro+ / Ultra (Background Execution enabled!) using your
monthly 2,000 Compute Units + 20 TB Google Drive (`MyDrive/StudioGPU_Queue/`):
  - Processes multi-user GPU render jobs in priority order (`HIGH` -> `NORMAL` -> `LOW`):
      1. `STUDIO_EDIT`   — Centralized SOLID `studio-edit` V6 on NVIDIA L4 (`h264_nvenc -gpu 0`)
      2. `STUDIO_3D`     — Pure-3D Blender 4.5 `CYCLES OPTIX` + NVENC grading (`studio-3d-engine`)
      3. `FFMPEG_NVENC`  — Hardware-accelerated multi-track transcode / upscale / color grade
  - Reports live heartbeat every 15s both to Google Drive (`status/heartbeat.json`) AND
    optionally to Social Studio Admin Panel (`POST /api/cloud-gpu/colab/heartbeat`).
  - Zero-Waste Auto-Shutdown: honors remote `STOP_AFTER_CURRENT` / `STOP_NOW` commands from
    Admin Panel AND automatically calls `google.colab.runtime.unassign()` after `idle_stop_minutes`
    with an empty inbox so ZERO Ultra Compute Units are wasted!
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PRIORITY_RANK = {"URGENT": 0, "HIGH": 1, "NORMAL": 2, "LOW": 3}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def detect_gpu_info() -> dict[str, Any]:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.used,utilization.gpu,driver_version",
                "--format=csv,noheader,nounits",
            ],
            text=True,
            timeout=8,
        ).strip()
        if out:
            parts = [p.strip() for p in out.splitlines()[0].split(",")]
            if len(parts) >= 5:
                return {
                    "available": True,
                    "gpuName": parts[0],
                    "vramTotalMb": int(float(parts[1])),
                    "vramUsedMb": int(float(parts[2])),
                    "utilizationPct": int(float(parts[3])),
                    "driverVersion": parts[4],
                }
    except Exception:
        pass
    return {
        "available": False,
        "gpuName": "CPU-Fallback",
        "vramTotalMb": 0,
        "vramUsedMb": 0,
        "utilizationPct": 0,
        "driverVersion": "none",
    }


class ColabGpuQueueWorker:
    def __init__(
        self,
        queue_root: str | Path = "/content/drive/MyDrive/StudioGPU_Queue",
        work_root: str | Path = "/content/studio_gpu_work",
        server_base_url: str = "",
        colab_token: str = "",
        idle_stop_minutes: int = 15,
        poll_interval_sec: int = 8,
        worker_id: str | None = None,
    ) -> None:
        self.queue_root = Path(queue_root)
        self.inbox_dir = self.queue_root / "inbox"
        self.processing_dir = self.queue_root / "processing"
        self.outbox_dir = self.queue_root / "outbox"
        self.status_dir = self.queue_root / "status"
        self.workers_status_dir = self.status_dir / "workers"
        self.bundles_dir = self.queue_root / "bundles"
        self.shared_bundles_dir = self.queue_root / "shared_bundles"
        self.work_root = Path(work_root)
        self.local_shared_bundles_root = Path("/content/shared_bundles") if Path("/content").exists() else (self.work_root / "_shared_bundles")

        if worker_id and worker_id.strip():
            self.worker_id = worker_id.strip()
        elif os.environ.get("STUDIO_GPU_WORKER_ID", "").strip():
            self.worker_id = os.environ.get("STUDIO_GPU_WORKER_ID", "").strip()
        else:
            gpu0 = detect_gpu_info()
            gname = str(gpu0.get("gpuName") or "gpu").upper()
            tier_tag = "l4" if ("L4" in gname or int(gpu0.get("vramTotalMb") or 0) >= 20000) else ("t4" if "T4" in gname else "gpu")
            self.worker_id = f"{tier_tag}_{uuid.uuid4().hex[:6]}"

        self.server_base_url = server_base_url.strip().rstrip("/")
        self.colab_token = colab_token.strip()
        self.idle_stop_minutes = max(3, int(idle_stop_minutes))
        self.poll_interval_sec = max(3, int(poll_interval_sec))

        self.started_at = time.time()
        self.last_job_finished_at = time.time()
        self.completed_jobs = 0
        self.failed_jobs = 0
        self.active_job_id: str | None = None
        self.active_job_label: str | None = None
        self.stop_requested_reason: str | None = None
        self.server_auto_stop_paused: bool = False
        self.server_auto_stop_paused_until_epoch: float = 0.0
        self.server_render_profile: str = "AUTO"

        for d in (
            self.inbox_dir,
            self.processing_dir,
            self.outbox_dir,
            self.status_dir,
            self.workers_status_dir,
            self.bundles_dir,
            self.shared_bundles_dir,
            self.work_root,
            self.local_shared_bundles_root,
        ):
            d.mkdir(parents=True, exist_ok=True)

    def _list_inbox_jobs(self) -> list[tuple[int, float, Path, dict[str, Any]]]:
        jobs: list[tuple[int, float, Path, dict[str, Any]]] = []
        if not self.inbox_dir.exists():
            return jobs
        for entry in self.inbox_dir.iterdir():
            if not entry.is_dir():
                continue
            meta_file = entry / "job.json"
            ready_flag = entry / ".ready"
            if not meta_file.exists():
                continue
            # If producer uses .ready marker, wait until upload finishes; allow legacy jobs without .uploading
            if (entry / ".uploading").exists() and not ready_flag.exists():
                continue
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
                created_ts = float(meta["createdAtEpoch"]) if "createdAtEpoch" in meta else float(meta_file.stat().st_mtime)
            except Exception:
                continue
            prio = PRIORITY_RANK.get(str(meta.get("priority", "NORMAL")).upper(), 2)
            jobs.append((prio, created_ts, entry, meta))
        jobs.sort(key=lambda x: (x[0], x[1]))
        return jobs

    def _read_drive_control_command(self) -> str:
        ctrl_path = self.status_dir / "control.json"
        if not ctrl_path.exists():
            return "CONTINUE"
        try:
            data = json.loads(ctrl_path.read_text(encoding="utf-8"))
            cmd = str(data.get("command", "CONTINUE")).upper()
            ts = float(data.get("requestedAtEpoch", 0))
            if ts > self.started_at - 5 and cmd in ("STOP_AFTER_CURRENT", "STOP_NOW"):
                return cmd
        except Exception:
            pass
        return "CONTINUE"

    def publish_heartbeat(self, state: str = "IDLE", extra: dict[str, Any] | None = None) -> str:
        gpu = detect_gpu_info()
        queue_depth = len(self._list_inbox_jobs())
        idle_sec = 0 if self.active_job_id else int(max(0, time.time() - self.last_job_finished_at))
        payload: dict[str, Any] = {
            "provider": "COLAB_ULTRA_L4",
            "workerId": self.worker_id,
            "capabilities": ["shared_bundle", "multi_worker", "urgent_priority"],
            "state": state,
            "gpuName": gpu["gpuName"],
            "vramTotalMb": gpu["vramTotalMb"],
            "vramUsedMb": gpu["vramUsedMb"],
            "utilizationPct": gpu["utilizationPct"],
            "driverVersion": gpu["driverVersion"],
            "queueDepth": queue_depth,
            "activeJobId": self.active_job_id,
            "activeJobLabel": self.active_job_label,
            "completedJobs": self.completed_jobs,
            "failedJobs": self.failed_jobs,
            "uptimeSec": int(time.time() - self.started_at),
            "freshBoot": (time.time() - self.started_at) < 20,
            "idleSec": idle_sec,
            "idleStopMinutes": self.idle_stop_minutes,
            "updatedAt": utc_now_iso(),
            "updatedAtEpoch": time.time(),
        }
        if extra:
            payload.update(extra)

        # 1. Always persist atomically to per-worker heartbeat + aggregate status/heartbeat.json
        self.workers_status_dir.mkdir(parents=True, exist_ok=True)
        w_hb_path = self.workers_status_dir / f"{self.worker_id}.json"
        w_tmp_path = self.workers_status_dir / f".{self.worker_id}.tmp"
        hb_path = self.status_dir / "heartbeat.json"
        tmp_path = self.status_dir / f".heartbeat_{self.worker_id}.tmp"
        try:
            raw_json = json.dumps(payload, indent=2)
            w_tmp_path.write_text(raw_json, encoding="utf-8")
            w_tmp_path.replace(w_hb_path)
            # Only overwrite legacy status/heartbeat.json with SLEEPING if no sibling worker is still live
            should_write_legacy = state.upper() not in ("SLEEPING", "STOPPED")
            if not should_write_legacy:
                now_ts = time.time()
                any_sibling_live = False
                for wf in self.workers_status_dir.glob("*.json"):
                    if wf.name == f"{self.worker_id}.json":
                        continue
                    try:
                        sib = json.loads(wf.read_text(encoding="utf-8"))
                        if str(sib.get("state", "")).upper() in ("IDLE", "RENDERING", "RUNNING") and (now_ts - float(sib.get("updatedAtEpoch", 0))) <= 120:
                            any_sibling_live = True
                            break
                    except Exception:
                        continue
                should_write_legacy = not any_sibling_live
            if should_write_legacy:
                tmp_path.write_text(raw_json, encoding="utf-8")
                tmp_path.replace(hb_path)
        except Exception as e:
            print(f"[colab-gpu] Heartbeat file write warning: {e}")

        # 2. Push live heartbeat to Social Studio Server (and pull remote Admin command!)
        server_cmd = "CONTINUE"
        if self.server_base_url and self.colab_token:
            try:
                req = urllib.request.Request(
                    f"{self.server_base_url}/api/cloud-gpu/colab/heartbeat",
                    data=json.dumps(payload).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "X-Colab-Token": self.colab_token,
                    },
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=8) as resp:
                    resp_data = json.loads(resp.read().decode("utf-8"))
                    server_cmd = str(resp_data.get("command", "CONTINUE")).upper()
                    paused = bool(resp_data.get("autoStopPaused", False))
                    paused_until = resp_data.get("autoStopPausedUntilEpoch")
                    if paused != self.server_auto_stop_paused:
                        if paused:
                            print("[colab-gpu] Admin paused Auto-Stop — staying awake until Admin clicks Resume or Stop!")
                        else:
                            print("[colab-gpu] Admin resumed normal Auto-Stop.")
                    self.server_auto_stop_paused = paused
                    self.server_auto_stop_paused_until_epoch = float(paused_until) if paused_until else 0.0
                    srv_auto_mins = resp_data.get("autoStopMinutes")
                    if isinstance(srv_auto_mins, (int, float)):
                        srv_m = int(srv_auto_mins)
                        if srv_m == 0:
                            self.idle_stop_minutes = 0
                        elif srv_m >= 3 and srv_m != self.idle_stop_minutes:
                            print(f"[colab-gpu] Synced idle auto-stop timer from server: {self.idle_stop_minutes}m -> {srv_m}m")
                            self.idle_stop_minutes = srv_m
                    srv_profile = str(resp_data.get("renderProfile") or "").strip().upper()
                    if srv_profile in ("AUTO", "TURBO", "QUALITY") and srv_profile != self.server_render_profile:
                        print(f"[colab-gpu] Synced Admin render profile: {self.server_render_profile} -> {srv_profile}")
                        self.server_render_profile = srv_profile
            except Exception as e:
                print(f"[colab-gpu] Server heartbeat sync notice: {e}")

        drive_cmd = self._read_drive_control_command()
        if server_cmd in ("STOP_NOW", "STOP_AFTER_CURRENT"):
            return server_cmd
        return drive_cmd

    def _run_cmd(self, cmd: list[str], cwd: Path, log_file: Path, env: dict[str, str] | None = None) -> None:
        merged_env = os.environ.copy()
        merged_env["SOCIAL_STUDIO_GPU_ENCODER"] = "h264_nvenc"
        merged_env["SOCIAL_STUDIO_GPU_INDEX"] = "0"
        if env:
            merged_env.update(env)
        print(f"[colab-gpu] Exec ({cwd}): {' '.join(cmd)}")
        with log_file.open("a", encoding="utf-8") as lf:
            lf.write(f"\n=== CMD: {' '.join(cmd)} ===\n")
            proc = subprocess.Popen(
                cmd,
                cwd=str(cwd),
                env=merged_env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
            )
            hb_stop = threading.Event()

            def _hb_loop() -> None:
                while not hb_stop.wait(15.0):
                    try:
                        self.publish_heartbeat(state="RENDERING")
                    except Exception:
                        pass

            hb_thread = threading.Thread(target=_hb_loop, daemon=True)
            hb_thread.start()
            assert proc.stdout is not None
            try:
                for line in proc.stdout:
                    lf.write(line)
                    if len(line.strip()) > 0:
                        print(f"  | {line.rstrip()[:220]}")
                rc = proc.wait()
            finally:
                hb_stop.set()
                hb_thread.join(timeout=2.0)
            if rc != 0:
                raise RuntimeError(f"Command failed (exit={rc}): {' '.join(cmd[:4])}")

    def _execute_studio_edit(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        bp_rel = str(meta.get("blueprintPath") or "edit_blueprint.json")
        bp_path = project_dir / bp_rel
        if not bp_path.exists():
            found = list(project_dir.rglob("edit_blueprint.json"))
            if not found:
                raise FileNotFoundError(f"edit_blueprint.json not found in {project_dir}")
            bp_path = found[0]
            project_dir = bp_path.parent

        engine_dir = Path("/content/studio-edit-engine")
        bundle = self.bundles_dir / "studio_edit_engine.zip"
        bundle_mtime_file = engine_dir / ".bundle_mtime"
        needs_extract = not engine_dir.exists()
        if bundle.exists() and not needs_extract:
            try:
                cur_mtime = str(int(bundle.stat().st_mtime))
                prev_mtime = bundle_mtime_file.read_text(encoding="utf-8").strip() if bundle_mtime_file.exists() else ""
                if cur_mtime != prev_mtime:
                    needs_extract = True
            except Exception:
                pass
        if needs_extract:
            if not bundle.exists():
                raise FileNotFoundError(f"Missing {bundle} — upload studio_edit_engine.zip to StudioGPU_Queue/bundles/")
            if engine_dir.exists():
                shutil.rmtree(engine_dir, ignore_errors=True)
            engine_dir.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(bundle, "r") as zf:
                zf.extractall(engine_dir)
            try:
                bundle_mtime_file.write_text(str(int(bundle.stat().st_mtime)), encoding="utf-8")
            except Exception:
                pass

        env = {
            "PYTHONPATH": str(engine_dir),
            "COLAB_GPU_WORKER": "1",
            "STUDIO_EDIT_COLAB_OFFLOAD": "0",
            "SOCIAL_STUDIO_GPU_ENCODER": "h264_nvenc",
        }
        self._run_cmd(
            [sys.executable, "-m", "studio_edit_engine.cli", "run-now", str(bp_path)],
            cwd=project_dir,
            log_file=log_file,
            env=env,
        )

        outputs: list[Path] = []
        for pattern in ("final/*.mp4", "output/*.mp4", "*.mp4", "qa/qa_master*.jpg", "qa/qa_report.json", "qa/*.jpg"):
            for p in sorted(project_dir.glob(pattern)):
                if p.is_file() and p not in outputs:
                    outputs.append(p)
        return outputs

    def _execute_studio_3d(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        engine_base = Path("/content/studio-3d-engine")
        candidates = [
            self.bundles_dir / "studio_3d_engine.zip",
            self.bundles_dir / "studio3d_cloud_bundle.zip",
            Path("/content/drive/MyDrive/Studio3D/studio3d_cloud_bundle.zip"),
        ]
        bundle = next((c for c in candidates if c.exists()), None)
        stamp_file = engine_base / ".bundle_stamp"
        expected_stamp = (
            f"{bundle.name}:{bundle.stat().st_size}:{int(bundle.stat().st_mtime)}"
            if bundle is not None
            else ""
        )
        has_cli = (engine_base / "cli.py").exists() or (engine_base / "studio-3d-engine" / "cli.py").exists()
        needs_extract = (not has_cli) or (
            bool(expected_stamp)
            and (not stamp_file.exists() or stamp_file.read_text(encoding="utf-8").strip() != expected_stamp)
        )
        if needs_extract:
            if not bundle:
                raise FileNotFoundError(
                    "studio_3d_engine.zip / studio3d_cloud_bundle.zip not found in StudioGPU_Queue/bundles/!"
                )
            engine_base.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(bundle, "r") as zf:
                zf.extractall(engine_base)
            stamp_file.write_text(expected_stamp, encoding="utf-8")

        engine_dir = (
            engine_base
            if (engine_base / "cli.py").exists()
            else (engine_base / "studio-3d-engine" if (engine_base / "studio-3d-engine" / "cli.py").exists() else engine_base)
        )
        if not (engine_dir / "cli.py").exists():
            raise FileNotFoundError(f"cli.py not found under extracted {engine_base}")

        # Persistent fast SSD cache across all Colab jobs (HDRIs, LUTs, 1K PBRs, mint_catalog.json, .blend prefabs)
        cache_dir = Path("/content/studio3d_cache")
        cache_dir.mkdir(parents=True, exist_ok=True)
        cache_marker = cache_dir / ".core_unpacked_v9"
        if not cache_marker.exists():
            cache_zip = self.bundles_dir / "studio3d_cache_core.zip"
            if cache_zip.exists():
                with zipfile.ZipFile(cache_zip, "r") as zf:
                    zf.extractall(cache_dir)
                cache_marker.write_text(utc_now_iso(), encoding="utf-8")
            elif (engine_dir / "_cache").exists():
                # Seed fast cache from bundle's _cache (e.g. mint_catalog.json + hdris)
                for item in (engine_dir / "_cache").iterdir():
                    dst = cache_dir / item.name
                    if not dst.exists():
                        if item.is_dir():
                            shutil.copytree(item, dst, dirs_exist_ok=True)
                        else:
                            shutil.copy2(item, dst)
                cache_marker.write_text(utc_now_iso(), encoding="utf-8")

        mode = str(meta.get("mode") or "qa").lower()
        bp_rel = str(meta.get("blueprintPath") or "blueprint.json")
        bp_path = project_dir / bp_rel
        if not bp_path.exists():
            found = list(project_dir.rglob("blueprint*.json"))
            if not found:
                raise FileNotFoundError(f"blueprint.json not found in {project_dir}")
            bp_path = found[0]
            project_dir = bp_path.parent

        # Ensure Blender 4.5.10 Linux binary is installed on fast /content SSD (and cache tar.xz in Drive once!)
        blender_bin = str(meta.get("blenderBin") or "/content/blender-4.5.10-linux-x64/blender")
        if not Path(blender_bin).exists():
            cached_tar = self.bundles_dir / "blender-4.5.10-linux-x64.tar.xz"
            self._run_cmd(
                [
                    "bash",
                    "-c",
                    "apt-get -qq update && apt-get -qq install -y libegl1 libgl1 libxrender1 libxi6 libxkbcommon0 libsm6 fontconfig fonts-dejavu-core",
                ],
                cwd=job_work,
                log_file=log_file,
            )
            if cached_tar.exists():
                self._run_cmd(["tar", "-xf", str(cached_tar), "-C", "/content"], cwd=job_work, log_file=log_file)
            else:
                self._run_cmd(
                    [
                        "bash",
                        "-c",
                        "wget -qO /tmp/blender.tar.xz https://download.blender.org/release/Blender4.5/blender-4.5.10-linux-x64.tar.xz && tar -xf /tmp/blender.tar.xz -C /content",
                    ],
                    cwd=job_work,
                    log_file=log_file,
                )
                try:
                    if Path("/tmp/blender.tar.xz").exists():
                        shutil.copy2("/tmp/blender.tar.xz", str(cached_tar))
                except Exception:
                    pass
                Path("/tmp/blender.tar.xz").unlink(missing_ok=True)

        # Auto-select optimal Turbo engine & parallel GPU workers for detected Colab GPU (T4 15GB vs L4 24GB / A100)
        gpu = detect_gpu_info()
        vram_mb = int(gpu.get("vramTotalMb") or 0)
        gpu_name = str(gpu.get("gpuName") or "").upper()
        is_high_vram = vram_mb >= 20000 or "L4" in gpu_name or "A100" in gpu_name or "4090" in gpu_name
        req_engine = str(meta.get("renderEngine") or "AUTO").strip().upper()
        profile = self.server_render_profile
        if req_engine in ("", "AUTO"):
            if profile == "QUALITY":
                render_engine = "CYCLES_GPU" if is_high_vram else "T4_TURBO"
                default_workers = 2 if is_high_vram else 2
                default_samples = 20 if is_high_vram else 14
            elif profile == "TURBO":
                render_engine = "L4_TURBO" if is_high_vram else "T4_TURBO"
                default_workers = 4 if is_high_vram else 2
                default_samples = 8 if is_high_vram else 8
            elif is_high_vram:
                render_engine = "L4_TURBO"
                default_workers = 3
                default_samples = 10
            else:
                render_engine = "T4_TURBO"
                default_workers = 2
                default_samples = 8
        else:
            render_engine = req_engine
            default_workers = 3 if is_high_vram else 2
            default_samples = 10 if render_engine == "L4_TURBO" else 8

        workers = max(1, min(4, int(meta.get("workers") or default_workers)))
        samples = max(6, min(64, int(meta.get("samples") or default_samples)))
        res_pct = "70" if profile == "TURBO" else ("100" if profile == "QUALITY" else ("75" if is_high_vram else "68"))

        studio3d_env = {
            "STUDIO3D_ENGINE_ROOT": str(engine_dir),
            "STUDIO3D_CACHE_DIR": str(cache_dir),
            "STUDIO3D_PROJECT_ROOT": str(project_dir),
            "STUDIO3D_BLENDER_BIN": blender_bin,
            "STUDIO3D_RENDER_ENGINE": render_engine,
            "STUDIO3D_CYCLES_SAMPLES": str(samples),
            "STUDIO3D_CYCLES_RES_PCT": res_pct,
            "STUDIO3D_STATIC_OCEAN": "1" if render_engine in ("T4_TURBO", "L4_TURBO") else "0",
            "PYTHONPATH": str(engine_dir),
        }
        print(
            f"[colab-gpu] STUDIO_3D turbo config: gpu={gpu.get('gpuName')} ({vram_mb}MB) "
            f"| engine={render_engine} | workers={workers} | samples={samples} | mode={mode}",
            flush=True,
        )

        # Stage 1: Ensure PBR textures, 2K Sky HDRIs & 6 Filmic LUTs (instant once cached!)
        self._run_cmd([sys.executable, str(engine_dir / "cli.py"), "prep-cache"], cwd=engine_dir, log_file=log_file, env=studio3d_env)
        # Stage 2: Pre-download any topic CC0 .glb models + ESRI/SRTM 3D GIS tiles referenced by this blueprint
        self._run_cmd(
            [sys.executable, str(engine_dir / "cli.py"), "prep-assets", "--blueprint", str(bp_path)],
            cwd=engine_dir,
            log_file=log_file,
            env=studio3d_env,
        )

        # Stage 3: Execute fast QA or full render+grade+composite on Colab GPU!
        cmd = [
            sys.executable,
            str(engine_dir / "cli.py"),
            mode,
            "--blueprint",
            str(bp_path),
            "--workers",
            str(workers),
            "--samples",
            str(samples),
        ]
        if meta.get("extraArgs"):
            cmd.extend(str(a) for a in meta["extraArgs"])

        self._run_cmd(cmd, cwd=engine_dir, log_file=log_file, env=studio3d_env)

        outputs: list[Path] = []
        for pattern in ("final/*.mp4", "output/*.mp4", "qa/*.jpg", "qa/*.png"):
            for p in sorted(project_dir.rglob(pattern)):
                if p.is_file() and p not in outputs:
                    outputs.append(p)
        return outputs

    def _execute_ffmpeg_nvenc(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        ffmpeg_args = meta.get("ffmpegArgs")
        if not isinstance(ffmpeg_args, list) or not ffmpeg_args:
            raise ValueError("FFMPEG_NVENC job requires non-empty ffmpegArgs[]")
        out_name = str(meta.get("outputFile") or "final_master.mp4")
        out_path = project_dir / out_name
        out_path.parent.mkdir(parents=True, exist_ok=True)
        resolved = [str(a).replace("{PROJECT}", str(project_dir)).replace("{OUTPUT}", str(out_path)) for a in ffmpeg_args]
        self._run_cmd(["ffmpeg", "-y", "-hide_banner", *resolved], cwd=project_dir, log_file=log_file)
        return [out_path] if out_path.exists() else []

    def _ensure_remotion_runner(self, log_file: Path) -> Path:
        runner_dir = Path("/content/remotion-gpu-runner")
        render_js = runner_dir / "render_bundle.mjs"
        batch_js = runner_dir / "render_batch.mjs"
        has_deps = (
            (runner_dir / "node_modules" / "@remotion" / "renderer").exists()
            and (runner_dir / ".browser_ready").exists()
        )
        runner_dir.mkdir(parents=True, exist_ok=True)
        if not has_deps:
            # Ensure Node 20/22 exists on Colab (lazy one-time install per session ~25s)
            node_ok = False
            try:
                ver = subprocess.check_output(["node", "-v"], text=True, timeout=5).strip()
                major = int(ver.lstrip("v").split(".")[0])
                node_ok = major >= 20
            except Exception:
                node_ok = False
            if not node_ok:
                self._run_cmd(
                    ["bash", "-c", "curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get -qq install -y nodejs"],
                    cwd=runner_dir,
                    log_file=log_file,
                )
            pkg_json = runner_dir / "package.json"
            if not pkg_json.exists():
                pkg_json.write_text(
                    json.dumps(
                        {
                            "name": "colab-remotion-gpu-runner",
                            "private": True,
                            "type": "module",
                            "dependencies": {
                                "@remotion/renderer": "^4.0.0",
                            },
                        },
                        indent=2,
                    ),
                    encoding="utf-8",
                )
            if not (runner_dir / "node_modules" / "@remotion" / "renderer").exists():
                self._run_cmd(
                    ["npm", "install", "--no-audit", "--no-fund", "--silent"],
                    cwd=runner_dir,
                    log_file=log_file,
                )
            self._run_cmd(
                [
                    "node",
                    "-e",
                    "import('@remotion/renderer').then(async m => { const r = await m.ensureBrowser(); console.log('[colab-remotion] Browser ready:', r); })",
                ],
                cwd=runner_dir,
                log_file=log_file,
            )
            (runner_dir / ".browser_ready").write_text("ok\n", encoding="utf-8")
        if not render_js.exists():
            render_js.write_text(
                """import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderMedia, selectComposition } from "@remotion/renderer";

const specPath = process.argv[2];
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const serveUrl = path.resolve(spec.bundleDir);
const outMp4 = path.resolve(spec.outputPath);
const compId = String(spec.compositionId || "MainVideo");
const inputProps = spec.inputProps || {};
const crf = Math.max(14, Math.min(28, Number(spec.crf || 19)));
const cpuCount = os.cpus().length || 4;
const concurrency = Math.max(2, Math.min(8, Number(spec.concurrency || Math.max(2, cpuCount))));

async function runWithGl(glMode) {
  const chromiumOptions = { gl: glMode, disableWebSecurity: true };
  const composition = await selectComposition({ serveUrl, id: compId, inputProps, chromiumOptions });
  console.log(`[colab-remotion] ${composition.id}: ${composition.width}x${composition.height}@${composition.fps}fps (${composition.durationInFrames}f) | gl=${glMode} | workers=${concurrency}`);
  let lastPct = -10;
  const t0 = Date.now();
  await renderMedia({
    composition,
    serveUrl,
    codec: "h264",
    pixelFormat: "yuv420p",
    crf,
    x264Preset: "veryfast",
    imageFormat: "jpeg",
    jpegQuality: 92,
    concurrency,
    outputLocation: outMp4,
    inputProps,
    chromiumOptions,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 100);
      if (pct >= lastPct + 10) {
        lastPct = pct;
        console.log(`[colab-remotion] Progress: ${pct}% (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    },
  });
  console.log(`[colab-remotion] DONE in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${outMp4}`);
}

try {
  await runWithGl("angle-egl");
} catch (err) {
  console.warn(`[colab-remotion] angle-egl fallback to multi-core swangle (${err?.message || err})`);
  await runWithGl("swangle");
}
""",
                encoding="utf-8",
            )
        # Always write latest turbo batch renderer (reuses ONE persistent Chrome browser for all scenes!)
        batch_js.write_text(
            """import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureBrowser, openBrowser, renderMedia, selectComposition } from "@remotion/renderer";

const specPath = process.argv[2];
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
const serveUrl = path.resolve(spec.bundleDir);
const outDir = path.resolve(spec.outDir);
const items = Array.isArray(spec.items) ? spec.items : [];
const crf = Math.max(15, Math.min(28, Number(spec.crf || 20)));
const jpegQuality = Math.max(80, Math.min(98, Number(spec.jpegQuality || 92)));
const x264Preset = String(spec.x264Preset || "veryfast");
const cpuCount = os.cpus().length || 4;
const concurrency = Math.max(2, Math.min(8, Number(spec.concurrency || Math.max(2, cpuCount))));

fs.mkdirSync(outDir, { recursive: true });
const tAll = Date.now();

async function renderBatchWithGl(glMode) {
  if (typeof ensureBrowser === "function") {
    await ensureBrowser();
  }
  const chromiumOptions = { gl: glMode, disableWebSecurity: true };
  let browser = null;
  if (typeof openBrowser === "function") {
    browser = await openBrowser("chrome", { chromiumOptions });
  }
  try {
    console.log(`[colab-remotion-batch] Starting ${items.length} scenes | gl=${glMode} | concurrency=${concurrency} | preset=${x264Preset} | crf=${crf} | jpeg=${jpegQuality}`);
    let done = 0;
    for (const it of items) {
      const itemId = String(it.item_id || it.id);
      const compId = String(it.composition_id || itemId).replace(/_/g, "-");
      const outMp4 = path.join(outDir, `${itemId}.mp4`);
      if (fs.existsSync(outMp4) && fs.statSync(outMp4).size > 20000) {
        done++;
        continue;
      }
      const comp = await selectComposition({
        serveUrl,
        id: compId,
        chromiumOptions,
        ...(browser ? { puppeteerInstance: browser } : {}),
      });
      await renderMedia({
        composition: comp,
        serveUrl,
        codec: "h264",
        pixelFormat: "yuv420p",
        crf,
        x264Preset,
        imageFormat: "jpeg",
        jpegQuality,
        concurrency,
        offthreadVideoCacheSizeInBytes: 512 * 1024 * 1024,
        outputLocation: outMp4,
        chromiumOptions,
        ...(browser ? { puppeteerInstance: browser } : {}),
      });
      done++;
      if (done % 5 === 0 || done === items.length) {
        console.log(`[colab-remotion-batch] Rendered ${done}/${items.length} (${((Date.now() - tAll) / 1000).toFixed(1)}s)`);
      }
    }
    console.log(`[colab-remotion-batch] ALL DONE ${done}/${items.length} in ${((Date.now() - tAll) / 1000).toFixed(1)}s`);
  } finally {
    if (browser) {
      try { await browser.close({ silent: true }); } catch {}
    }
  }
}

try {
  await renderBatchWithGl("angle-egl");
} catch (err) {
  console.warn(`[colab-remotion-batch] angle-egl fallback to swangle (${err?.message || err})`);
  await renderBatchWithGl("swangle");
}
""",
            encoding="utf-8",
        )
        return runner_dir

    def _resolve_shared_bundle(self, shared_id: str, expected_bytes: int = 0) -> Path:
        """Extracts a shared Remotion bundle.zip ONCE onto fast local /content SSD and reuses it
        in 0.00s across all chunks of a multi-chunk 92-scene batch (zero repeat unzip/download!)."""
        safe_id = "".join(c for c in str(shared_id) if c.isalnum() or c in ("_", "-"))
        if not safe_id:
            raise ValueError("Invalid sharedBundleId")
        local_dir = self.local_shared_bundles_root / safe_id
        marker = local_dir / ".unpacked"
        if marker.exists():
            return local_dir
        remote_zip = self.shared_bundles_dir / safe_id / "bundle.zip"
        deadline = time.time() + 30.0
        while time.time() < deadline:
            try:
                if remote_zip.exists():
                    sz = remote_zip.stat().st_size
                    if (expected_bytes > 0 and sz >= expected_bytes) or (expected_bytes == 0 and sz > 100):
                        break
            except OSError:
                pass
            time.sleep(1.5)
        if not remote_zip.exists():
            raise FileNotFoundError(f"Shared bundle not found on Drive: {remote_zip}")
        tmp_unpack = self.local_shared_bundles_root / f".tmp_{safe_id}_{uuid.uuid4().hex[:6]}"
        tmp_unpack.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(remote_zip, "r") as zf:
            zf.extractall(tmp_unpack)
        (tmp_unpack / ".unpacked").write_text(utc_now_iso(), encoding="utf-8")
        if local_dir.exists():
            shutil.rmtree(local_dir, ignore_errors=True)
        shutil.move(str(tmp_unpack), str(local_dir))
        return local_dir

    def _execute_remotion_batch(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        shared_bundle_id = str(meta.get("sharedBundleId") or "").strip()
        if shared_bundle_id:
            bundle_dir = self._resolve_shared_bundle(
                shared_bundle_id,
                expected_bytes=int(meta.get("sharedBundleBytes") or 0),
            )
        else:
            bundle_dir = project_dir / "bundle"
            if not bundle_dir.exists():
                bundle_dir = project_dir
        items_path = project_dir / "items.json"
        if not items_path.exists():
            raise FileNotFoundError(f"items.json not found in {project_dir}")
        items = json.loads(items_path.read_text(encoding="utf-8"))
        runner_dir = self._ensure_remotion_runner(log_file)
        out_dir = job_work / "remotion_out"
        out_dir.mkdir(parents=True, exist_ok=True)
        spec_file = job_work / "batch_spec.json"
        spec_payload = {
            "bundleDir": str(bundle_dir),
            "outDir": str(out_dir),
            "items": items,
            "crf": int(meta.get("crf") or 20),
            "jpegQuality": int(meta.get("jpegQuality") or 92),
            "x264Preset": str(meta.get("x264Preset") or "veryfast"),
            "concurrency": int(meta.get("concurrency") or 0),
        }
        spec_file.write_text(json.dumps(spec_payload), encoding="utf-8")
        self._run_cmd(["node", str(runner_dir / "render_batch.mjs"), str(spec_file)], cwd=runner_dir, log_file=log_file)

        # Package all rendered MP4s with ZIP_STORED (instant, 0% CPU since H.264 is already compressed!)
        out_zip = job_work / "remotion_cache_out.zip"
        mp4s = sorted(out_dir.glob("*.mp4"))
        if not mp4s:
            raise RuntimeError("REMOTION_BATCH produced 0 MP4 files!")
        with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_STORED) as zf:
            for mp4 in mp4s:
                zf.write(mp4, mp4.name)
        return [out_zip]

    def _execute_remotion_render(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        bundle_dir = project_dir / "bundle"
        if not bundle_dir.exists():
            bundle_dir = project_dir
        runner_dir = self._ensure_remotion_runner(log_file)
        out_name = str(meta.get("outputFile") or "final_master.mp4")
        out_path = job_work / out_name
        spec_file = job_work / "render_spec.json"
        spec_payload = {
            "bundleDir": str(bundle_dir),
            "outputPath": str(out_path),
            "compositionId": meta.get("compositionId") or "MainVideo",
            "inputProps": meta.get("inputProps") or {},
            "crf": meta.get("crf") or 19,
            "concurrency": meta.get("concurrency") or 8,
        }
        spec_file.write_text(json.dumps(spec_payload), encoding="utf-8")
        self._run_cmd(["node", str(runner_dir / "render_bundle.mjs"), str(spec_file)], cwd=runner_dir, log_file=log_file)
        return [out_path] if out_path.exists() else []

    def _execute_hyperframes_render(self, job_work: Path, meta: dict[str, Any], log_file: Path) -> list[Path]:
        project_dir = job_work / "project"
        self._ensure_remotion_runner(log_file)
        out_name = str(meta.get("outputFile") or "final_master.mp4")
        out_path = project_dir / out_name
        workers = str(meta.get("workers") or 8)
        quality = str(meta.get("quality") or "high")
        self._run_cmd(
            ["npx", "--yes", "hyperframes@0.10.40", "render", "--workers", workers, "--quality", quality, "-o", str(out_path)],
            cwd=project_dir,
            log_file=log_file,
        )
        return [out_path] if out_path.exists() else []

    def process_one_job(self, job_dir: Path, meta: dict[str, Any]) -> bool:
        job_id = str(meta.get("jobId") or job_dir.name)
        job_type = str(meta.get("type") or "STUDIO_EDIT").upper()
        user_label = str(meta.get("user") or meta.get("channel") or "studio")

        # Guard against Google Drive FUSE propagation lag for large payload.zip blobs!
        expected_zip_bytes = int(meta.get("payloadZipBytes") or 0)
        expect_zip = expected_zip_bytes > 0 or int(meta.get("fileCount") or 0) > 0
        if expect_zip:
            wait_deadline = time.time() + 30.0
            while time.time() < wait_deadline:
                if not job_dir.exists():
                    return False  # Claimed by a sibling parallel Colab GPU worker!
                pz = job_dir / "payload.zip"
                try:
                    if pz.exists():
                        sz = pz.stat().st_size
                        if (expected_zip_bytes > 0 and sz >= expected_zip_bytes) or (expected_zip_bytes == 0 and sz > 100):
                            break
                except OSError:
                    pass
                time.sleep(1.5)

        claimed_dir = self.processing_dir / job_id
        # Cross-Account Google Drive FUSE Anti-Collision Lease:
        # 1) Secondary T4 workers stagger 4.0s on single heavy STUDIO_3D/STUDIO_EDIT jobs so primary L4 claims cleanly first!
        if self.worker_id.startswith("t4_") and job_type in ("STUDIO_3D", "STUDIO_EDIT"):
            time.sleep(4.0)
        # 2) Multi-Worker Atomic Claim + 3.5s cross-account FUSE lease check (L4 deterministically wins any tie!)
        if claimed_dir.exists() or not job_dir.exists():
            print(f"[colab-gpu:{self.worker_id}] Job {job_id} already claimed by sibling worker — skipping.")
            return False
        claims_dir = self.queue_root / "status" / "claims"
        claims_dir.mkdir(parents=True, exist_ok=True)
        my_lease = claims_dir / f"{job_id}__{self.worker_id}.claim"
        try:
            my_lease.write_text(f"{self.worker_id}\n{time.time()}", encoding="utf-8")
            time.sleep(3.5)
            contenders = sorted(p.name.split("__", 1)[1].removesuffix(".claim") for p in claims_dir.glob(f"{job_id}__*.claim"))
            # Deterministic priority: L4/A100 beats T4, then lexicographical worker_id
            if contenders:
                winner = sorted(contenders, key=lambda w: (0 if not w.startswith("t4_") else 1, w))[0]
                if winner != self.worker_id:
                    print(f"[colab-gpu:{self.worker_id}] Cross-account lease won by {winner}; skipping {job_id}.")
                    return False
            if claimed_dir.exists() or not job_dir.exists():
                print(f"[colab-gpu:{self.worker_id}] Job {job_id} already moved by sibling worker — skipping.")
                return False
            os.rename(str(job_dir), str(claimed_dir))
            claim_file = claimed_dir / ".claimed_by"
            if not claim_file.exists():
                claim_file.write_text(self.worker_id, encoding="utf-8")
        except (FileNotFoundError, FileExistsError, OSError) as claim_err:
            print(f"[colab-gpu:{self.worker_id}] Sibling worker claimed {job_id} ({claim_err}) — continuing.")
            return False

        self.active_job_id = job_id
        self.active_job_label = f"{job_type} ({user_label})"
        print(f"\n[colab-gpu:{self.worker_id}] >>> Claimed job {job_id} [{job_type}] prio={meta.get('priority','NORMAL')} for {user_label}")

        job_work = self.work_root / job_id
        if job_work.exists():
            shutil.rmtree(job_work, ignore_errors=True)
        (job_work / "project").mkdir(parents=True, exist_ok=True)
        log_file = job_work / "render.log"
        t0 = time.time()
        self.publish_heartbeat(state="RENDERING")

        result: dict[str, Any] = {
            "jobId": job_id,
            "type": job_type,
            "user": user_label,
            "status": "FAILED",
            "gpuName": detect_gpu_info()["gpuName"],
            "startedAt": utc_now_iso(),
            "outputs": [],
            "error": None,
        }
        out_job_dir = self.outbox_dir / job_id
        out_job_dir.mkdir(parents=True, exist_ok=True)

        try:
            payload_zip = claimed_dir / "payload.zip"
            if payload_zip.exists():
                with zipfile.ZipFile(payload_zip, "r") as zf:
                    zf.extractall(job_work / "project")
            else:
                for item in claimed_dir.iterdir():
                    if item.name in ("job.json", ".ready"):
                        continue
                    dest = job_work / "project" / item.name
                    if item.is_dir():
                        shutil.copytree(item, dest, dirs_exist_ok=True)
                    else:
                        shutil.copy2(item, dest)

            if job_type == "STUDIO_EDIT":
                outputs = self._execute_studio_edit(job_work, meta, log_file)
            elif job_type == "STUDIO_3D":
                outputs = self._execute_studio_3d(job_work, meta, log_file)
            elif job_type == "REMOTION_RENDER":
                outputs = self._execute_remotion_render(job_work, meta, log_file)
            elif job_type == "REMOTION_BATCH":
                outputs = self._execute_remotion_batch(job_work, meta, log_file)
            elif job_type == "HYPERFRAMES_RENDER":
                outputs = self._execute_hyperframes_render(job_work, meta, log_file)
            elif job_type == "FFMPEG_NVENC":
                outputs = self._execute_ffmpeg_nvenc(job_work, meta, log_file)
            else:
                raise ValueError(f"Unsupported Colab GPU job type: {job_type}")

            copied_names: list[str] = []
            output_sizes: dict[str, int] = {}
            total_out_bytes = 0
            for p in outputs:
                dest = out_job_dir / p.name
                shutil.copy2(p, dest)
                sz = p.stat().st_size
                copied_names.append(p.name)
                output_sizes[p.name] = sz
                total_out_bytes += sz

            result["status"] = "COMPLETED"
            result["outputs"] = copied_names
            result["outputSizes"] = output_sizes
            self.completed_jobs += 1
            print(f"[colab-gpu] <<< COMPLETED {job_id} in {time.time() - t0:.1f}s -> {copied_names}")
            # Give Google Drive FUSE time to flush large rendered MP4s before writing .done!
            if total_out_bytes >= 50 * 1024 * 1024:
                time.sleep(10.0)
            elif total_out_bytes >= 5 * 1024 * 1024:
                time.sleep(4.0)
        except Exception as err:
            result["status"] = "FAILED"
            result["error"] = f"{err}\n{traceback.format_exc()[-1200:]}"
            self.failed_jobs += 1
            print(f"[colab-gpu] !!! FAILED {job_id}: {err}")
        finally:
            result["finishedAt"] = utc_now_iso()
            result["durationSec"] = round(time.time() - t0, 2)
            if log_file.exists():
                shutil.copy2(log_file, out_job_dir / "render.log")
            (out_job_dir / "result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
            (out_job_dir / ".done").write_text("ok\n", encoding="utf-8")
            shutil.rmtree(claimed_dir, ignore_errors=True)
            shutil.rmtree(job_work, ignore_errors=True)
            self.active_job_id = None
            self.active_job_label = None
            self.last_job_finished_at = time.time()
            self.publish_heartbeat(state="IDLE")
        return True

    def run_forever(self, auto_unassign_colab: bool = True) -> None:
        gpu = detect_gpu_info()
        print(
            f"[colab-gpu:{self.worker_id}] Social Studio Universal GPU Worker ONLINE | GPU={gpu['gpuName']} ({gpu['vramTotalMb']} MiB) | "
            f"Queue={self.queue_root} | Auto-Stop Idle={self.idle_stop_minutes}m | Multi-Worker Pool + Shared Bundle Ready!"
        )
        self.publish_heartbeat(state="IDLE")

        while True:
            cmd = self.publish_heartbeat(state="IDLE")
            if cmd in ("STOP_NOW", "STOP_AFTER_CURRENT"):
                self.stop_requested_reason = f"Remote Admin command: {cmd}"
                break

            jobs = self._list_inbox_jobs()
            claimed_any = False
            for _, _, job_dir, meta in jobs:
                if self.process_one_job(job_dir, meta):
                    claimed_any = True
                    break
            if claimed_any:
                continue

            # Honor Admin's 1-hour Auto-Stop Pause hold (server will send STOP_AFTER_CURRENT when the 1h hold expires!)
            if self.server_auto_stop_paused and (
                self.server_auto_stop_paused_until_epoch <= 0
                or time.time() < self.server_auto_stop_paused_until_epoch + 30
            ):
                self.last_job_finished_at = time.time()
                time.sleep(self.poll_interval_sec)
                continue

            idle_sec = time.time() - self.last_job_finished_at
            if self.idle_stop_minutes > 0 and idle_sec >= self.idle_stop_minutes * 60:
                self.stop_requested_reason = f"Idle for {self.idle_stop_minutes} minutes — zero-waste auto-shutdown"
                break

            time.sleep(self.poll_interval_sec)

        print(f"[colab-gpu] Shutting down cleanly ({self.stop_requested_reason})...")
        self.publish_heartbeat(state="SLEEPING", extra={"stopReason": self.stop_requested_reason})

        if auto_unassign_colab:
            try:
                from google.colab import runtime  # type: ignore

                print("[colab-gpu] Calling google.colab.runtime.unassign() — 0 Compute Units used from now!")
                time.sleep(2)
                runtime.unassign()
            except ImportError:
                print("[colab-gpu] Not running inside Colab runtime — exiting process cleanly.")


if __name__ == "__main__":
    worker = ColabGpuQueueWorker(
        queue_root=os.environ.get("STUDIO_GPU_QUEUE_ROOT", "/content/drive/MyDrive/StudioGPU_Queue"),
        server_base_url=os.environ.get("SOCIAL_STUDIO_SERVER_URL", "https://studio.rivaanshprep.com"),
        colab_token=os.environ.get("SOCIAL_STUDIO_COLAB_TOKEN", ""),
        idle_stop_minutes=int(os.environ.get("COLAB_IDLE_STOP_MINUTES", "15")),
    )
    worker.run_forever(auto_unassign_colab=os.environ.get("COLAB_AUTO_UNASSIGN", "1") == "1")
