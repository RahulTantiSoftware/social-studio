#!/usr/bin/env python3
"""
Generates pre-configured Google Colab Ultra GPU Worker notebooks for Social Studio:
  1. `StudioGPU_L4_Turbo.ipynb`     — NVIDIA L4 (24 GB VRAM • 12 vCPU • OptiX + NVENC • L4_TURBO)
  2. `StudioGPU_T4_Budget.ipynb`    — Tesla T4  (15 GB VRAM • ~1.32 units/hr • T4_TURBO)
  3. `StudioGPU_Ultra_L4_Worker.ipynb` — Default alias (identical to L4 Turbo)

All notebooks automatically read `MyDrive/StudioGPU_Queue/.colab_token` when `SOCIAL_STUDIO_COLAB_TOKEN`
is left blank in Cell 2, so switching between T4 and L4 from the Admin Panel works in 1 click without
re-pasting your secret token!
"""
from __future__ import annotations

import json
from pathlib import Path


def build_notebook(gpu_tier: str = "L4") -> dict:
    is_l4 = gpu_tier.upper() == "L4"
    title_gpu = "NVIDIA L4 24GB • L4_TURBO" if is_l4 else "Tesla T4 15GB • T4_TURBO Budget"
    rate_hint = "~2.0–4.8 units/hr (Fastest 3D OptiX + 12 vCPU Remotion)" if is_l4 else "~1.32 units/hr (Cheapest • ~1,500 hrs/mo)"
    colab_meta = (
        {"provenance": [], "gpuType": "L4", "machine_shape": "hm"}
        if is_l4
        else {"provenance": [], "gpuType": "T4", "machine_shape": "standard"}
    )

    cells = [
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                f"# Social Studio — Google Colab Ultra GPU Worker (`{title_gpu}`)\n",
                "\n",
                f"**Pre-Configured GPU Profile:** `{title_gpu}` ({rate_hint}) — **₹0 extra** inside Google AI Ultra (2,000 Compute Units/mo + 20 TB Drive).\n",
                "- Handles **ALL Social Studio users** from `MyDrive/StudioGPU_Queue/inbox/` (`HIGH` → `NORMAL` → `LOW`).\n",
                "- Runs **`REMOTION_BATCH`** (49+ scenes on persistent GPU Chrome), **`STUDIO_EDIT` V6 (`h264_nvenc`)**, and **V9 Pure-3D Blender 4.5 (`STUDIO_3D`)**.\n",
                "- **1-Click Start:** Just click **Runtime → Run all**! Token is loaded automatically from `StudioGPU_Queue/.colab_token` (or enter in Cell 2).\n",
                "- **Zero-Waste Auto-Stop:** Automatically calls `google.colab.runtime.unassign()` when idle OR when Admin clicks **Stop / Switch GPU**!\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                f"#@title 1. Mount Google Drive & Verify {gpu_tier.upper()} GPU\n",
                "from google.colab import drive\n",
                "drive.mount('/content/drive', force_remount=False)\n",
                "!nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv\n",
                "!ffmpeg -hide_banner -encoders 2>/dev/null | grep -E 'h264_nvenc|hevc_nvenc' || true\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "#@title 2. Configure Social Studio Heartbeat & Auto-Stop (Auto-Reads Saved Token)\n",
                "import os, pathlib\n",
                "SOCIAL_STUDIO_SERVER_URL = 'https://studio.rivaanshprep.com' #@param {type:'string'}\n",
                "SOCIAL_STUDIO_COLAB_TOKEN = '' #@param {type:'string'}\n",
                "IDLE_AUTO_STOP_MINUTES = 60 #@param {type:'integer'}\n",
                "INSTALL_BLENDER_45 = True #@param {type:'boolean'}\n",
                "AUTO_UNASSIGN_ON_STOP = True #@param {type:'boolean'}\n",
                "\n",
                "QUEUE_ROOT = '/content/drive/MyDrive/StudioGPU_Queue'\n",
                "tok_file = pathlib.Path(QUEUE_ROOT) / '.colab_token'\n",
                "if SOCIAL_STUDIO_COLAB_TOKEN.strip():\n",
                "    tok_file.parent.mkdir(parents=True, exist_ok=True)\n",
                "    tok_file.write_text(SOCIAL_STUDIO_COLAB_TOKEN.strip(), encoding='utf-8')\n",
                "elif tok_file.exists():\n",
                "    SOCIAL_STUDIO_COLAB_TOKEN = tok_file.read_text(encoding='utf-8').strip()\n",
                "\n",
                "os.environ['STUDIO_GPU_QUEUE_ROOT'] = QUEUE_ROOT\n",
                "os.environ['SOCIAL_STUDIO_SERVER_URL'] = SOCIAL_STUDIO_SERVER_URL\n",
                "os.environ['SOCIAL_STUDIO_COLAB_TOKEN'] = SOCIAL_STUDIO_COLAB_TOKEN\n",
                "os.environ['COLAB_IDLE_STOP_MINUTES'] = str(IDLE_AUTO_STOP_MINUTES)\n",
                "os.environ['COLAB_AUTO_UNASSIGN'] = '1' if AUTO_UNASSIGN_ON_STOP else '0'\n",
                "print('Configured queue root:', QUEUE_ROOT, '| Token loaded:', bool(SOCIAL_STUDIO_COLAB_TOKEN), '| Idle auto-stop:', IDLE_AUTO_STOP_MINUTES, 'min')\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "#@title 3. Fast Environment Setup (Pillow/NumPy + Cached Blender 4.5.10)\n",
                "import os, subprocess, pathlib, shutil\n",
                "subprocess.run(['pip', 'install', '-q', 'pillow', 'numpy', 'scipy', 'requests'], check=False)\n",
                "if INSTALL_BLENDER_45 and not pathlib.Path('/content/blender-4.5.10-linux-x64/blender').exists():\n",
                "    subprocess.run('apt-get -qq update && apt-get -qq install -y libegl1 libgl1 libxrender1 libxi6 libxkbcommon0 libsm6 fontconfig fonts-dejavu-core', shell=True, check=False)\n",
                "    cached_tar = pathlib.Path(QUEUE_ROOT) / 'bundles' / 'blender-4.5.10-linux-x64.tar.xz'\n",
                "    if cached_tar.exists():\n",
                "        print('Extracting cached Blender 4.5.10 from Google Drive (~5s)...')\n",
                "        subprocess.run(['tar', '-xf', str(cached_tar), '-C', '/content'], check=True)\n",
                "    else:\n",
                "        print('Downloading Blender 4.5.10 Linux x64 (~25s, cached once to Drive)...')\n",
                "        subprocess.run('wget -qO /tmp/blender.tar.xz https://download.blender.org/release/Blender4.5/blender-4.5.10-linux-x64.tar.xz && tar -xf /tmp/blender.tar.xz -C /content', shell=True, check=True)\n",
                "        try:\n",
                "            cached_tar.parent.mkdir(parents=True, exist_ok=True)\n",
                "            shutil.copy2('/tmp/blender.tar.xz', str(cached_tar))\n",
                "        except Exception:\n",
                "            pass\n",
                "        pathlib.Path('/tmp/blender.tar.xz').unlink(missing_ok=True)\n",
                "    print('Blender 4.5.10 ready!')\n",
                "else:\n",
                "    print('Blender already installed or skipped.')\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "#@title 4. Start Universal Social Studio GPU Queue Worker (Auto-Reloads Latest Worker)\n",
                "import importlib, pathlib, sys\n",
                "worker_py = pathlib.Path(QUEUE_ROOT) / 'bundles' / 'colab_gpu_worker.py'\n",
                "if not worker_py.exists():\n",
                "    raise FileNotFoundError(f'Upload colab_gpu_worker.py to {worker_py} first!')\n",
                "if str(worker_py.parent) not in sys.path:\n",
                "    sys.path.insert(0, str(worker_py.parent))\n",
                "import colab_gpu_worker\n",
                "importlib.reload(colab_gpu_worker)\n",
                "worker = colab_gpu_worker.ColabGpuQueueWorker(\n",
                "    queue_root=QUEUE_ROOT,\n",
                "    server_base_url=SOCIAL_STUDIO_SERVER_URL,\n",
                "    colab_token=SOCIAL_STUDIO_COLAB_TOKEN,\n",
                "    idle_stop_minutes=IDLE_AUTO_STOP_MINUTES,\n",
                ")\n",
                "worker.run_forever(auto_unassign_colab=AUTO_UNASSIGN_ON_STOP)\n",
            ],
        },
    ]
    return {
        "nbformat": 4,
        "nbformat_minor": 0,
        "metadata": {
            "colab": colab_meta,
            "kernelspec": {"name": "python3", "display_name": "Python 3"},
            "language_info": {"name": "python"},
            "accelerator": "GPU",
        },
        "cells": cells,
    }


if __name__ == "__main__":
    base = Path(__file__).resolve().parent
    (base / "StudioGPU_L4_Turbo.ipynb").write_text(json.dumps(build_notebook("L4"), indent=2) + "\n", encoding="utf-8")
    (base / "StudioGPU_T4_Budget.ipynb").write_text(json.dumps(build_notebook("T4"), indent=2) + "\n", encoding="utf-8")
    (base / "StudioGPU_Ultra_L4_Worker.ipynb").write_text(json.dumps(build_notebook("L4"), indent=2) + "\n", encoding="utf-8")
    print("Generated StudioGPU_L4_Turbo.ipynb, StudioGPU_T4_Budget.ipynb, and StudioGPU_Ultra_L4_Worker.ipynb")
