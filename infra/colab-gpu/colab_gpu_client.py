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


def _rclone_sync_down(subpath: str, local_dir: Path, *, timeout_sec: int = 360) -> bool:
    base = _rclone_base_cmd()
    if not base:
        return False
    local_dir.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [*base, "copy", f"{DEFAULT_RCLONE_REMOTE}/{subpath}", str(local_dir), "--quiet", "--retries", "1"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
        timeout=timeout_sec,
    )
    return proc.returncode == 0


def _ensure_outbox_outputs_synced(
    job_id: str,
    out_dir: Path,
    expected_names: list[str],
    expected_sizes: dict[str, int] | None = None,
    *,
    max_wait_sec: int = 240,
) -> bool:
    """Guards against Google Drive FUSE outbox lag where small .done/result.json files appear
    before a large 500MB-1.5GB rendered .mp4 finishes syncing out of Colab! Keeps polling rclone
    until every expected output file exists locally and matches its reported byte size."""
    names = [n for n in expected_names if n]
    if not names:
        return True
    sizes = expected_sizes or {}
    end_t = time.time() + max_wait_sec
    while True:
        all_ok = True
        for name in names:
            p = out_dir / name
            exp_sz = int(sizes.get(name) or 0)
            if not p.exists():
                all_ok = False
                break
            actual_sz = p.stat().st_size
            if exp_sz > 0 and actual_sz < exp_sz:
                all_ok = False
                break
            if exp_sz == 0 and name.lower().endswith((".mp4", ".zip")) and actual_sz < 10_000:
                all_ok = False
                break
        if all_ok:
            return True
        if time.time() >= end_t:
            return False
        time.sleep(5)
        if DEFAULT_RCLONE_REMOTE:
            _rclone_sync_down(f"outbox/{job_id}", out_dir, timeout_sec=600)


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


def _upload_job_dir_atomic(local_job_dir: Path, job_id: str, *, payload_timeout: int = 420) -> bool:
    """Uploads payload.zip FIRST -> settles Google Drive FUSE -> uploads job.json -> uploads .ready LAST.
    Eliminates the Drive FUSE race where small .ready/job.json files appear on Colab before a large
    (30–500 MB) payload.zip finishes propagating."""
    if not DEFAULT_RCLONE_REMOTE:
        return True
    base = _rclone_base_cmd()
    if not base:
        return False
    remote_job = f"{DEFAULT_RCLONE_REMOTE}/inbox/{job_id}"
    payload_zip = local_job_dir / "payload.zip"
    if payload_zip.exists():
        size_mb = payload_zip.stat().st_size / (1024 * 1024)
        p1 = subprocess.run(
            [*base, "copyto", str(payload_zip), f"{remote_job}/payload.zip", "--drive-chunk-size", "32M", "--quiet"],
            check=False,
            timeout=payload_timeout,
        )
        if p1.returncode != 0:
            return False
        # Give Google Drive FUSE on Colab time to index the large blob before exposing .ready
        time.sleep(15.0 if size_mb >= 100.0 else (10.0 if size_mb >= 20.0 else (4.0 if size_mb >= 3.0 else 1.5)))

    job_json = local_job_dir / "job.json"
    if job_json.exists():
        p2 = subprocess.run(
            [*base, "copyto", str(job_json), f"{remote_job}/job.json", "--quiet"],
            check=False,
            timeout=60,
        )
        if p2.returncode != 0:
            return False
        time.sleep(1.0)

    ready_file = local_job_dir / ".ready"
    if ready_file.exists():
        p3 = subprocess.run(
            [*base, "copyto", str(ready_file), f"{remote_job}/.ready", "--quiet"],
            check=False,
            timeout=60,
        )
        return p3.returncode == 0
    return True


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


PRECOMPRESSED_EXTS = {
    ".mp4", ".m4a", ".mp3", ".aac", ".ogg", ".webm", ".mov",
    ".jpg", ".jpeg", ".png", ".webp", ".gif", ".zip", ".gz", ".xz", ".glb",
}


def zip_project_dir(
    project_dir: Path,
    zip_path: Path,
    *,
    extra_files: list[tuple[Path, str]] | None = None,
    skip_rel_prefixes: tuple[str, ...] = (),
) -> int:
    count = 0
    skip_dirs = {
        ".git", "node_modules", "__pycache__", ".remotion_cache",
        "partial_movie_files", "rejected",
    }
    norm_prefixes = tuple(p.strip("/").replace("\\", "/").lower() for p in skip_rel_prefixes if p)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
        for root, dirs, files in os.walk(project_dir):
            dirs[:] = [
                d for d in dirs
                if d not in skip_dirs and not d.startswith("_engine_")
            ]
            for fn in files:
                fp = Path(root) / fn
                rel = fp.relative_to(project_dir)
                rel_posix = rel.as_posix().lower()
                if any(rel_posix == pref or rel_posix.startswith(pref + "/") for pref in norm_prefixes):
                    continue
                comp = zipfile.ZIP_STORED if fp.suffix.lower() in PRECOMPRESSED_EXTS else zipfile.ZIP_DEFLATED
                zf.write(fp, str(rel), compress_type=comp)
                count += 1
        for src_fp, arc_name in (extra_files or []):
            if src_fp.exists() and src_fp.is_file():
                comp = zipfile.ZIP_STORED if src_fp.suffix.lower() in PRECOMPRESSED_EXTS else zipfile.ZIP_DEFLATED
                zf.write(src_fp, arc_name, compress_type=comp)
                count += 1
    return count


def _collect_portable_external_files(
    bp_obj: Any,
    project_dir: Path,
    ext_map: dict[str, tuple[Path, str]],
) -> Any:
    """Rewrites any external absolute file path (e.g. /workspace/_shared_audio/...) inside an
    edit_blueprint.json into a portable relative path `_colab_ext/<idx>_<basename>` so Colab
    GPU can render ANY studio-edit project with zero missing-asset errors."""
    proj_resolved = project_dir.resolve()
    if isinstance(bp_obj, dict):
        return {k: _collect_portable_external_files(v, project_dir, ext_map) for k, v in bp_obj.items()}
    if isinstance(bp_obj, list):
        return [_collect_portable_external_files(v, project_dir, ext_map) for v in bp_obj]
    if isinstance(bp_obj, str) and len(bp_obj) > 3:
        s = bp_obj.strip()
        if s.startswith("/") or (len(s) > 2 and s[1] == ":" and s[2] in ("\\", "/")):
            try:
                p = Path(s)
                if p.exists() and p.is_file():
                    p_res = p.resolve()
                    try:
                        rel = p_res.relative_to(proj_resolved)
                        return rel.as_posix()
                    except ValueError:
                        key = str(p_res)
                        if key not in ext_map:
                            arc = f"_colab_ext/{len(ext_map):03d}_{p_res.name}"
                            ext_map[key] = (p_res, arc)
                        return ext_map[key][1]
            except Exception:
                pass
    return bp_obj


def submit_remotion_batch(
    *,
    bundle_dir: Path,
    items: list[dict[str, Any]],
    cache_dir: Path,
    crf: int = 20,
    jpeg_quality: int = 92,
    x264_preset: str = "veryfast",
    concurrency: int = 0,
    priority: str = "HIGH",
    user: str = "studio",
    timeout_sec: int = 1200,
    queue_dir: Path = DEFAULT_QUEUE_DIR,
) -> dict[str, Any]:
    """Submits a pre-bundled Remotion 4 batch (`bundle/` + `items.json`) to Colab GPU and
    extracts returned `<item_id>.mp4` clips directly into `cache_dir`."""
    st = read_colab_status(queue_dir)
    if not st["online"]:
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": f"Colab is {st['state']}", "colabStatus": st}
    if int(st.get("queueDepth") or 0) > 4:
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": "Colab queue busy", "colabStatus": st}

    job_id = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"
    local_job_dir = queue_dir / "inbox" / job_id
    local_job_dir.mkdir(parents=True, exist_ok=True)
    uploading_flag = local_job_dir / ".uploading"
    uploading_flag.write_text("1\n", encoding="utf-8")

    zip_path = local_job_dir / "payload.zip"
    file_count = 0
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
        for root, _, files in os.walk(bundle_dir):
            for fn in files:
                fp = Path(root) / fn
                rel = fp.relative_to(bundle_dir).as_posix()
                comp = zipfile.ZIP_STORED if fp.suffix.lower() in PRECOMPRESSED_EXTS else zipfile.ZIP_DEFLATED
                zf.write(fp, f"bundle/{rel}", compress_type=comp)
                file_count += 1
        zf.writestr("items.json", json.dumps(items, indent=2), compress_type=zipfile.ZIP_DEFLATED)
        file_count += 1

    meta = {
        "jobId": job_id,
        "type": "REMOTION_BATCH",
        "priority": priority.upper(),
        "user": user,
        "crf": crf,
        "jpegQuality": jpeg_quality,
        "x264Preset": x264_preset,
        "concurrency": concurrency,
        "itemCount": len(items),
        "fileCount": file_count,
        "payloadZipBytes": zip_path.stat().st_size,
        "createdAtEpoch": time.time(),
    }
    (local_job_dir / "job.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    uploading_flag.unlink(missing_ok=True)
    (local_job_dir / ".ready").write_text("ok\n", encoding="utf-8")

    if not _upload_job_dir_atomic(local_job_dir, job_id, payload_timeout=360):
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": "Failed uploading payload.zip to Drive"}

    out_dir = queue_dir / "outbox" / job_id
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if DEFAULT_RCLONE_REMOTE:
            _rclone_sync_down(f"outbox/{job_id}", out_dir)
        if (out_dir / ".done").exists() and (out_dir / "result.json").exists():
            res = json.loads((out_dir / "result.json").read_text(encoding="utf-8"))
            if res.get("status") != "COMPLETED":
                return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "result": res, "error": res.get("error")}
            _ensure_outbox_outputs_synced(
                job_id,
                out_dir,
                list(res.get("outputs") or ["remotion_cache_out.zip"]),
                res.get("outputSizes") if isinstance(res.get("outputSizes"), dict) else None,
            )
            out_zip = out_dir / "remotion_cache_out.zip"
            if not out_zip.exists():
                return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "error": "Missing remotion_cache_out.zip"}
            cache_dir.mkdir(parents=True, exist_ok=True)
            extracted: list[str] = []
            with zipfile.ZipFile(out_zip, "r") as zf:
                for member in zf.namelist():
                    if member.lower().endswith(".mp4"):
                        target = cache_dir / Path(member).name
                        with zf.open(member) as src_f, target.open("wb") as dst_f:
                            shutil.copyfileobj(src_f, dst_f)
                        extracted.append(str(target))
            return {"ok": True, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "result": res, "extractedFiles": extracted}
        time.sleep(5)
    return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "error": f"Timed out after {timeout_sec}s"}


def submit_studio_edit_portable(
    *,
    project_dir: Path,
    blueprint_path: Path,
    priority: str = "NORMAL",
    user: str = "studio",
    timeout_sec: int = 1200,
    max_payload_mb: int = 1500,
    queue_dir: Path = DEFAULT_QUEUE_DIR,
) -> dict[str, Any]:
    """Packages a portable studio-edit project (inlining any `/workspace/_shared_*` audio/icon files
    into `_colab_ext/` + writing `_colab_blueprint.json` inside the zip only — zero mutation to the
    workspace!) and runs full `h264_nvenc` compositing on Colab GPU."""
    st = read_colab_status(queue_dir)
    if not st["online"]:
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": f"Colab is {st['state']}", "colabStatus": st}
    if int(st.get("queueDepth") or 0) > 4:
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": "Colab queue busy", "colabStatus": st}

    bp_raw = json.loads(blueprint_path.read_text(encoding="utf-8"))
    ext_map: dict[str, tuple[Path, str]] = {}
    portable_bp = _collect_portable_external_files(bp_raw, project_dir, ext_map)
    if isinstance(portable_bp.get("export"), dict):
        portable_bp["export"]["use_gpu_nvenc"] = True

    job_id = f"{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}"
    local_job_dir = queue_dir / "inbox" / job_id
    local_job_dir.mkdir(parents=True, exist_ok=True)
    uploading_flag = local_job_dir / ".uploading"
    uploading_flag.write_text("1\n", encoding="utf-8")

    bp_json_text = json.dumps(portable_bp, indent=2, ensure_ascii=False)
    tmp_bp_file = local_job_dir / "_colab_blueprint.json"
    tmp_bp_file.write_text(bp_json_text, encoding="utf-8")
    extra_files = [*ext_map.values(), (tmp_bp_file, "_colab_blueprint.json")]

    # Never upload final/output/shorts/qa (prevents bloat & recursion); also skip clips/ingredients/tts_clips if not referenced by blueprint!
    skip_prefixes: list[str] = ["final", "output", "shorts", "qa"]
    bp_lower = bp_json_text.lower()
    if "clips/" not in bp_lower and "clips\\" not in bp_lower:
        skip_prefixes.append("clips")
    if "ingredients/" not in bp_lower and "ingredients\\" not in bp_lower:
        skip_prefixes.append("ingredients")
    if "tts_clips/" not in bp_lower and "tts_clips\\" not in bp_lower:
        skip_prefixes.append("build/tts_clips")

    zip_path = local_job_dir / "payload.zip"
    file_count = zip_project_dir(
        project_dir,
        zip_path,
        extra_files=extra_files,
        skip_rel_prefixes=tuple(skip_prefixes),
    )
    tmp_bp_file.unlink(missing_ok=True)
    if zip_path.stat().st_size > max_payload_mb * 1024 * 1024:
        shutil.rmtree(local_job_dir, ignore_errors=True)
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": f"Payload > {max_payload_mb}MB"}

    meta = {
        "jobId": job_id,
        "type": "STUDIO_EDIT",
        "priority": priority.upper(),
        "user": user,
        "blueprintPath": "_colab_blueprint.json",
        "fileCount": file_count,
        "payloadZipBytes": zip_path.stat().st_size,
        "createdAtEpoch": time.time(),
    }
    (local_job_dir / "job.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    uploading_flag.unlink(missing_ok=True)
    (local_job_dir / ".ready").write_text("ok\n", encoding="utf-8")

    if not _upload_job_dir_atomic(local_job_dir, job_id, payload_timeout=480):
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": "Failed uploading studio-edit payload.zip to Drive"}

    out_dir = queue_dir / "outbox" / job_id
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if DEFAULT_RCLONE_REMOTE:
            _rclone_sync_down(f"outbox/{job_id}", out_dir)
        if (out_dir / ".done").exists() and (out_dir / "result.json").exists():
            res = json.loads((out_dir / "result.json").read_text(encoding="utf-8"))
            if res.get("status") != "COMPLETED":
                return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "result": res, "error": res.get("error")}
            _ensure_outbox_outputs_synced(
                job_id,
                out_dir,
                list(res.get("outputs") or []),
                res.get("outputSizes") if isinstance(res.get("outputSizes"), dict) else None,
            )
            dest_final = project_dir / "final"
            dest_qa = project_dir / "qa"
            dest_final.mkdir(parents=True, exist_ok=True)
            dest_qa.mkdir(parents=True, exist_ok=True)
            copied: list[str] = []
            for name in res.get("outputs", []):
                src = out_dir / name
                if not src.exists():
                    continue
                if name.lower().endswith(".mp4"):
                    target = dest_final / name
                else:
                    target = dest_qa / name
                shutil.copy2(src, target)
                copied.append(str(target))
            return {"ok": True, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "result": res, "downloadedFiles": copied}
        time.sleep(6)
    return {"ok": False, "routed": "COLAB_ULTRA_L4", "jobId": job_id, "error": f"Timed out after {timeout_sec}s"}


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
        "payloadZipBytes": zip_path.stat().st_size,
        "createdAtEpoch": time.time(),
    }
    if input_props is not None:
        meta["inputProps"] = input_props
    if ffmpeg_args:
        meta["ffmpegArgs"] = ffmpeg_args
    (local_job_dir / "job.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    uploading_flag.unlink(missing_ok=True)
    (local_job_dir / ".ready").write_text("ok\n", encoding="utf-8")

    if not _upload_job_dir_atomic(local_job_dir, job_id, payload_timeout=420):
        return {"ok": False, "routed": "LOCAL_CPU_FALLBACK", "reason": "Failed uploading payload.zip to Drive"}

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
            if res.get("status") == "COMPLETED":
                _ensure_outbox_outputs_synced(
                    job_id,
                    out_dir,
                    list(res.get("outputs") or []),
                    res.get("outputSizes") if isinstance(res.get("outputSizes"), dict) else None,
                )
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
        choices=["STUDIO_EDIT", "STUDIO_3D", "REMOTION_RENDER", "REMOTION_BATCH", "HYPERFRAMES_RENDER", "FFMPEG_NVENC"],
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
