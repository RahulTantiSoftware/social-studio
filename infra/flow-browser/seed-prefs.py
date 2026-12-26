#!/usr/bin/env python3
"""Safely ensure Chrome saves Flow downloads to /flow-staging/downloads across ALL profiles (Default, Profile 1, Profile 2, ...) without clobbering login state."""
import json
import os
import sys

PROFILE_DIR = sys.argv[1] if len(sys.argv) > 1 else "/data/chrome-profile"
DOWNLOAD_DIR = sys.argv[2] if len(sys.argv) > 2 else "/flow-staging/downloads"

os.makedirs(PROFILE_DIR, exist_ok=True)
os.makedirs(DOWNLOAD_DIR, exist_ok=True)


def patch_profile(prof_path: str) -> None:
    os.makedirs(prof_path, exist_ok=True)
    prefs_path = os.path.join(prof_path, "Preferences")
    data = {}
    if os.path.exists(prefs_path):
        try:
            with open(prefs_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    data = loaded
        except Exception:
            # Leave corrupted/locked file untouched instead of overwriting user login data
            return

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
    # Allow automatic multiple downloads from labs.google / flow.google.com without prompting
    default_content["automatic_downloads"] = 1

    tmp_path = prefs_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(tmp_path, prefs_path)


# Always patch Default + every additional Google profile (Profile 1, Profile 2, ...)
targets = [os.path.join(PROFILE_DIR, "Default")]
for entry in sorted(os.listdir(PROFILE_DIR)):
    full = os.path.join(PROFILE_DIR, entry)
    if os.path.isdir(full) and entry.startswith("Profile "):
        targets.append(full)

for t in targets:
    patch_profile(t)
