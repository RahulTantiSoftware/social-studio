#!/usr/bin/env python3
"""Safely ensure Chrome saves Flow downloads to /flow-staging/downloads without clobbering profile state."""
import json
import os
import sys

PROFILE_DIR = sys.argv[1] if len(sys.argv) > 1 else "/data/chrome-profile"
DOWNLOAD_DIR = sys.argv[2] if len(sys.argv) > 2 else "/flow-staging/downloads"

default_dir = os.path.join(PROFILE_DIR, "Default")
prefs_path = os.path.join(default_dir, "Preferences")
os.makedirs(default_dir, exist_ok=True)
os.makedirs(DOWNLOAD_DIR, exist_ok=True)

data = {}
if os.path.exists(prefs_path):
    try:
        with open(prefs_path, "r", encoding="utf-8") as f:
            loaded = json.load(f)
            if isinstance(loaded, dict):
                data = loaded
    except Exception:
        # Leave corrupted/locked file untouched instead of overwriting user login data
        sys.exit(0)

download = data.setdefault("download", {})
download["default_directory"] = DOWNLOAD_DIR
download["prompt_for_download"] = False
download["directory_upgrade"] = True

savefile = data.setdefault("savefile", {})
savefile["default_directory"] = DOWNLOAD_DIR

profile = data.setdefault("profile", {})
profile["exit_type"] = "Normal"
profile["exited_cleanly"] = True
default_content = profile.setdefault("default_content_setting_values", {})
# Allow automatic multiple downloads from labs.google / flow.google.com without blocking Flow scene clips
default_content["automatic_downloads"] = 1

tmp_path = prefs_path + ".tmp"
with open(tmp_path, "w", encoding="utf-8") as f:
    json.dump(data, f, separators=(",", ":"))
os.replace(tmp_path, prefs_path)
