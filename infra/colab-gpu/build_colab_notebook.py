#!/usr/bin/env python3
"""Generates `StudioGPU_Ultra_L4_Worker.ipynb` ready to run on Google Colab Ultra (NVIDIA L4 24GB)."""
from __future__ import annotations

import json
from pathlib import Path


def build_notebook() -> dict:
    cells = [
        {
            "cell_type": "markdown",
            "metadata": {},
            "source": [
                "# Social Studio — Universal Google Colab Ultra (`NVIDIA L4 24GB`) GPU Worker\n",
                "\n",
                "**Zero-Waste Monthly Ultra GPU Farm (Already Included in ₹6,500 Google AI Ultra — 2,000 Compute Units/mo + 20 TB Drive!):**\n",
                "- Handles **ALL Social Studio users** from `MyDrive/StudioGPU_Queue/inbox/` (`HIGH` → `NORMAL` → `LOW` priority).\n",
                "- Runs **`studio-edit` V6 (`h264_nvenc -gpu 0`)**, **Pure-3D Blender 4.5 `CYCLES OPTIX` (`studio-3d-engine`)**, and **NVENC batch renders**.\n",
                "- **Background Execution (`Colab Pro+ / Ultra`):** Close your browser or laptop after clicking **Runtime → Run all** — it keeps rendering in Google's cloud!\n",
                "- **Zero-Waste Protection:** Automatically calls `google.colab.runtime.unassign()` after `15 minutes` idle OR immediately when Admin clicks **Turn OFF** in Social Studio!\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "#@title 1. Mount Google Drive (20 TB) & Verify NVIDIA L4 GPU\n",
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
                "#@title 2. Configure Social Studio Server Heartbeat & Auto-Stop\n",
                "import os\n",
                "SOCIAL_STUDIO_SERVER_URL = 'https://studio.rivaanshprep.com' #@param {type:'string'}\n",
                "SOCIAL_STUDIO_COLAB_TOKEN = '' #@param {type:'string'}\n",
                "IDLE_AUTO_STOP_MINUTES = 15 #@param {type:'integer'}\n",
                "INSTALL_BLENDER_45 = True #@param {type:'boolean'}\n",
                "AUTO_UNASSIGN_ON_STOP = True #@param {type:'boolean'}\n",
                "\n",
                "QUEUE_ROOT = '/content/drive/MyDrive/StudioGPU_Queue'\n",
                "os.environ['STUDIO_GPU_QUEUE_ROOT'] = QUEUE_ROOT\n",
                "os.environ['SOCIAL_STUDIO_SERVER_URL'] = SOCIAL_STUDIO_SERVER_URL\n",
                "os.environ['SOCIAL_STUDIO_COLAB_TOKEN'] = SOCIAL_STUDIO_COLAB_TOKEN\n",
                "os.environ['COLAB_IDLE_STOP_MINUTES'] = str(IDLE_AUTO_STOP_MINUTES)\n",
                "os.environ['COLAB_AUTO_UNASSIGN'] = '1' if AUTO_UNASSIGN_ON_STOP else '0'\n",
                "print('Configured queue root:', QUEUE_ROOT, '| Idle auto-stop:', IDLE_AUTO_STOP_MINUTES, 'min')\n",
            ],
        },
        {
            "cell_type": "code",
            "execution_count": None,
            "metadata": {},
            "outputs": [],
            "source": [
                "#@title 3. Fast Environment Setup (FFmpeg NVENC + Pillow/NumPy + Optional Blender 4.5.10 OptiX)\n",
                "import os, subprocess, pathlib\n",
                "subprocess.run(['pip', 'install', '-q', 'pillow', 'numpy', 'scipy', 'requests'], check=False)\n",
                "if INSTALL_BLENDER_45 and not pathlib.Path('/content/blender-4.5.10-linux-x64/blender').exists():\n",
                "    print('Installing Blender 4.5.10 Linux x64 (~30s)...')\n",
                "    subprocess.run('apt-get -qq update && apt-get -qq install -y libegl1 libgl1 libxrender1 libxi6 libxkbcommon0 libsm6 fontconfig', shell=True, check=False)\n",
                "    subprocess.run('wget -qO /tmp/blender.tar.xz https://download.blender.org/release/Blender4.5/blender-4.5.10-linux-x64.tar.xz && tar -xf /tmp/blender.tar.xz -C /content && rm -f /tmp/blender.tar.xz', shell=True, check=True)\n",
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
                "#@title 4. Start Universal Social Studio GPU Queue Worker (Auto-Unassigns When Idle!)\n",
                "import pathlib, sys\n",
                "worker_py = pathlib.Path(QUEUE_ROOT) / 'bundles' / 'colab_gpu_worker.py'\n",
                "if not worker_py.exists():\n",
                "    raise FileNotFoundError(f'Upload colab_gpu_worker.py to {worker_py} first!')\n",
                "sys.path.insert(0, str(worker_py.parent))\n",
                "import colab_gpu_worker\n",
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
            "colab": {
                "provenance": [],
                "gpuType": "L4",
                "machine_shape": "hm",
            },
            "kernelspec": {"name": "python3", "display_name": "Python 3"},
            "language_info": {"name": "python"},
            "accelerator": "GPU",
        },
        "cells": cells,
    }


if __name__ == "__main__":
    out = Path(__file__).resolve().parent / "StudioGPU_Ultra_L4_Worker.ipynb"
    out.write_text(json.dumps(build_notebook(), indent=2) + "\n", encoding="utf-8")
    print(f"Generated {out} ({out.stat().st_size} bytes)")
