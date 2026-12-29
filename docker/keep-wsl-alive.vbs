' Keeps WSL2 Ubuntu-24.04 (Docker + social-studio-worker) awake silently in background
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "wsl.exe -d Ubuntu-24.04 -- bash -lc ""exec sleep infinity""", 0, False
