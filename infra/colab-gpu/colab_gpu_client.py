#!/usr/bin/env python3
"""
Social Studio — Cloud VM <-> Google Colab Ultra (NVIDIA L4) GPU Bridge CLI (`studio-gpu`).

Lets any Cloud VM chat (`studio-edit`, `studio-3d-engine`, or `ffmpeg`) seamlessly check if
Google Colab Ultra NVIDIA L4 is online, submit heavy GPU jobs via the Drive/rclone queue,
and cleanly fall back to Cloud VM CPU (`libx264`) if Colab is sleeping (zero user stall!).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Any

DEFAULT_QUEUE_DIR = Path(os.environ.get("COLAB_GPU_QUEUE_DIR", "/workspace/studio-gpu-bridge/queue"))
DEFAULT_RCLONE_CONF = Path(os.environ.get("COLAB_GPU_RCLONE_CONF", "/workspace/studio-gpu-bridge/rclone.conf"))
DEFAULT_RCLONE_REMOTE = os.environ.get(
    "COLAB_GPU_RCLONE_REMOTE",
    "gdrive:StudioGPU_Queue" if DEFAULT_RCLONE_CONF.exists() else "",
).strip()
DEFAULT_SERVER_URL = os.environ.get("SOCIAL_STUDIO_SERVER_URL", "https://studio.rivaanshprep.com").rstrip("/")
DEFAULT_HEARTBEAT_TTL_SEC = int(os.environ.get("COLAB_GPU_HEARTBEAT_TTL_SEC", "120"))


def _find_rclone_bin() -> str | None:
    for candidate in (
        os.environ.get("RCLONE_BIN", ""),
        shutil.which("rclone") or "",
        "/workspace/_shared_tools/rclone",
        "/usr/local/bin/rclone",
        "/usr/bin/rclone",
    ):
        if candidate and Path(candidate).exists():
            return candidate
    return None


def _rclone_base_cmd() -> list[str] | None:
    rclone_bin = _find_rclone_bin()
    if not rclone_bin or not DEFAULT_RCLONE_REMOTE:
        return None
    cmd = [rclone_bin]
    if DEFAULT_RCLONE_CONF.exists():
        cmd.extend(["--config", str(DEFAULT_RCLONE_CONF)])
    return cmd


def _rclone_sync_down(subpath: str, local_dir: Path) -> bool:
    base = _rclone_base_cmd()
    if not base:
        return False
    local_dir.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [*base, "copy", f"{DEFAULT_RCLONE_REMOTE}/{subpath}", str(local_dir), "--quiet"],
        check=False,
        timeout=120,
    )
    return proc.returncode == 0


def _rclone_sync_up(local_dir: Path, subpath: str) -> bool:
    base = _rclone_base_cmd()
    if not base:
        return False
    proc = subprocess.run(
        [*base, "copy", str(local_dir), f"{DEFAULT_RCLONE_REMOTE}/{subpath}", "--quiet"],
        check=False,
        timeout=300,
    )
    return proc.returncode == 0


def read_colab_status(queue_dir: Path = DEFAULT_QUEUE_DIR) -> dict[str, Any]:
    status_dir = queue_dir / "status"
    _rclone_sync_down("status", status_dir)
    hb_path = status_dir / "heartbeat.json"
    if not hb_path.exists():
        return {"online": False, "state": "SLEEPING", "reason": "No heartbeat found yet"}
    try:
        hb = json.loads(hb_path.read_text(encoding="utf-8"))
        age = max(0.0, time.time() - float(hb.get("updatedAtEpoch", 0)))
        state = str(hb.get("state", "SLEEPING")).upper()
        online = state in ("IDLE", "RENDERING", "RUNNING") and age <= DEFAULT_HEARTBEAT_TTL_SEC
        return {
            "online": online,
            "state": state if online else "SLEEPING",
            "ageSec": round(age, 1),
            "gpuName": hb.get("gpuName", "NVIDIA L4"),
            "vramTotalMb": hb.get("vramTotalMb", 0),
            "queueDepth": hb.get("queueDepth", 0),
            "activeJobId": hb.get("activeJobId"),
            "completedJobs": hb.get("completedJobs", 0),
            "updatedAt": hb.get("updatedAt"),
        }
    except Exception as e:
        return {"online": False, "state": "SLEEPING", "reason": str(e)}


def zip_project_dir(project_dir: Path, zip_path: Path) -> int:
    count = 0
    skip_dirs = {".git", "node_modules", "__pycache__", ".remotion_cache", "partial_movie_files"}
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
        for root, dirs, files in os.walk(project_dir):
            dirs[:] = [d for d in dirs if d not in skip_dirs]
            for fn in files:
                fp = Path(root) / fn
                rel = fp.relative_to(project_dir)
                zf.write(fp, str(rel))
                count += 1
    return count


def submit_job(
    *,
    job_type: str,
    project_dir: Path,
    priority: str = "NORMAL",
    user: str = "studio",
    blueprint_path: str = "",
    mode: str = "qa",
    render_engine: str = "AUTO",
    workers: int = 0,
    samples: int = 0,
    composition_id: str = "MainVideo",
    input_props: dict[str, Any] | None = None,
    crf: int = 19,
    ffmpeg_args: list[str] | None = None,
    output_file: str = "final_master.mp4",
    out_target_path: Path | None = None,
    wait: bool = True,
    timeout_sec: int = 1800,
    fallback_cpu: bool = True,
    queue_dir: Path = DEFAULT_QUEUE_DIR,
) -> dict[str, Any]:
    st = read_colab_status(queue_dir)
    if not st["online"] and fallback_cpu and job_type.upper() in ("STUDIO_EDIT", "REMOTION_RENDER", "HYPERFRAMES_RENDER"):
        return {
            "ok": True,
            "routed": "LOCAL_CPU_FALLBACK",
            "reason": f"Colab Ultra L4 is currently {st['state']} — run locally on Cloud VM CPU.",
            "colabStatus": st,
        }

    job_id = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"
    local_job_dir = queue_dir / "inbox" / job_id
    local_job_dir.mkdir(parents=True, exist_ok=True)
    uploading_flag = local_job_dir / ".uploading"
    uploading_flag.write_text("1\n", encoding="utf-8")

    zip_path = local_job_dir / "payload.zip"
    file_count = zip_project_dir(project_dir, zip_path)
    meta = {
        "jobId": job_id,
        "type": job_type.upper(),
        "priority": priority.upper(),
        "user": user,
        "blueprintPath": blueprint_path,
        "mode": mode,
        "renderEngine": render_engine,
        "workers": workers,
        "samples": samples,
        "compositionId": composition_id,
        "crf": crf,
        "outputFile": output_file,
        "fileCount": file_count,
        "createdAtEpoch": time.time(),
    }
    if input_props is not None:
        meta["inputProps"] = input_props
    if ffmpeg_args:
        meta["ffmpegArgs"] = ffmpeg_args
    (local_job_dir / "job.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    uploading_flag.unlink(missing_ok=True)
    (local_job_dir / ".ready").write_text("ok\n", encoding="utf-8")

    if DEFAULT_RCLONE_REMOTE:
        # Upload payload & job.json first, then .ready so Colab never sees a half-uploaded job
        base = _rclone_base_cmd()
        if base:
            subprocess.run(
                [*base, "copy", str(local_job_dir), f"{DEFAULT_RCLONE_REMOTE}/inbox/{job_id}", "--exclude", ".ready", "--quiet"],
                check=False,
                timeout=300,
            )
            subprocess.run(
                [*base, "copyto", str(local_job_dir / ".ready"), f"{DEFAULT_RCLONE_REMOTE}/inbox/{job_id}/.ready", "--quiet"],
                check=False,
                timeout=60,
            )

    if not wait:
        return {"ok": True, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "status": "QUEUED", "colabStatus": st}

    out_dir = queue_dir / "outbox" / job_id
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if DEFAULT_RCLONE_REMOTE:
            _rclone_sync_down(f"outbox/{job_id}", out_dir)
        done_flag = out_dir / ".done"
        res_file = out_dir / "result.json"
        if done_flag.exists() and res_file.exists():
            res = json.loads(res_file.read_text(encoding="utf-8"))
            copied: list[str] = []
            is_motion_dir = "motion_studio" in str(project_dir).replace("\\", "/").lower()
            dest_mp4_dir = project_dir / ("output" if is_motion_dir else "final")
            dest_qa = project_dir / "qa"
            dest_mp4_dir.mkdir(parents=True, exist_ok=True)
            dest_qa.mkdir(parents=True, exist_ok=True)
            for name in res.get("outputs", []):
                src = out_dir / name
                if not src.exists():
                    continue
                if out_target_path is not None and name.lower().endswith(".mp4"):
                    out_target_path.parent.mkdir(parents=True, exist_ok=True)
                    target = out_target_path
                else:
                    target = (dest_qa if name.lower().endswith((".jpg", ".png")) else dest_mp4_dir) / name
                shutil.copy2(src, target)
                copied.append(str(target))
            return {
                "ok": res.get("status") == "COMPLETED",
                "routed": "COLAB_ULTRA_L4",
                "jobId": job_id,
                "result": res,
                "downloadedFiles": copied,
            }
        time.sleep(6)

    return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "error": f"Timed out after {timeout_sec}s"}


def send_remote_stop(command: str = "STOP_AFTER_CURRENT", queue_dir: Path = DEFAULT_QUEUE_DIR) -> dict[str, Any]:
    status_dir = queue_dir / "status"
    status_dir.mkdir(parents=True, exist_ok=True)
    payload = {"command": command.upper(), "requestedAtEpoch": time.time()}
    (status_dir / "control.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    if DEFAULT_RCLONE_REMOTE:
        _rclone_sync_up(status_dir, "status")
    return {"ok": True, **payload}


def main() -> int:
    ap = argparse.ArgumentParser(prog="studio-gpu", description="Social Studio Colab Ultra NVIDIA L4 GPU Bridge")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status", help="Check live Colab Ultra L4 heartbeat status")

    p_sub = sub.add_parser("submit", help="Submit a GPU job to Colab Ultra L4 queue")
    p_sub.add_argument(
        "--type",
        choices=["STUDIO_EDIT", "STUDIO_3D", "REMOTION_RENDER", "HYPERFRAMES_RENDER", "FFMPEG_NVENC"],
        default="STUDIO_EDIT",
    )
    p_sub.add_argument("--project", required=True, help="Project or bundle folder path")
    p_sub.add_argument("--blueprint", default="", help="Relative blueprint path inside project")
    p_sub.add_argument("--mode", default="qa", help="For STUDIO_3D: qa | render")
    p_sub.add_argument("--render-engine", default="AUTO", help="For STUDIO_3D: AUTO | T4_TURBO | L4_TURBO | CYCLES_GPU")
    p_sub.add_argument("--workers", type=int, default=0, help="For STUDIO_3D: parallel GPU workers (0 = auto 2 on T4 / 3 on L4)")
    p_sub.add_argument("--samples", type=int, default=0, help="For STUDIO_3D: Cycles samples (0 = auto 10 on T4 / 14 on L4)")
    p_sub.add_argument("--composition-id", default="MainVideo", help="For REMOTION_RENDER")
    p_sub.add_argument("--props-file", default="", help="JSON file of inputProps for REMOTION_RENDER")
    p_sub.add_argument("--crf", type=int, default=19)
    p_sub.add_argument("--ffmpeg-args-json", default="", help="JSON list of ffmpeg args for FFMPEG_NVENC")
    p_sub.add_argument("--output-file", default="final_master.mp4", help="Output filename")
    p_sub.add_argument("--out-target", default="", help="Exact local destination path for returned .mp4")
    p_sub.add_argument("--priority", choices=["HIGH", "NORMAL", "LOW"], default="NORMAL")
    p_sub.add_argument("--user", default="studio")
    p_sub.add_argument("--no-wait", action="store_true")
    p_sub.add_argument("--no-fallback-cpu", action="store_true")
    p_sub.add_argument("--timeout", type=int, default=1800)

    p_stop = sub.add_parser("stop", help="Ask Colab Ultra L4 worker to stop & unassign after current job")
    p_stop.add_argument("--now", action="store_true")

    args = ap.parse_args()
    if args.cmd == "status":
        print(json.dumps(read_colab_status(), indent=2))
        return 0
    if args.cmd == "stop":
        print(json.dumps(send_remote_stop("STOP_NOW" if args.now else "STOP_AFTER_CURRENT"), indent=2))
        return 0
    if args.cmd == "submit":
        ff_args = json.loads(args.ffmpeg_args_json) if args.ffmpeg_args_json else None
        props_obj = json.loads(Path(args.props_file).read_text(encoding="utf-8")) if args.props_file else None
        res = submit_job(
            job_type=args.type,
            project_dir=Path(args.project).resolve(),
            priority=args.priority,
            user=args.user,
            blueprint_path=args.blueprint,
            mode=args.mode,
            render_engine=args.render_engine,
            workers=args.workers,
            samples=args.samples,
            composition_id=args.composition_id,
            input_props=props_obj,
            crf=args.crf,
            ffmpeg_args=ff_args,
            output_file=args.output_file,
            out_target_path=Path(args.out_target).resolve() if args.out_target else None,
            wait=not args.no_wait,
            timeout_sec=args.timeout,
            fallback_cpu=not args.no_fallback_cpu,
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("ok") else 1
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
