' Social Studio - Silent Windows Login Auto-Starter for WSL2 Docker Worker
' Starts Ubuntu-24.04 WSL2 + Docker + social-studio-worker and keeps WSL2 alive in background.
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run "wsl.exe -d Ubuntu-24.04 -u root -- bash -lc ""(systemctl start docker || service docker start || true) && docker start social-studio-worker && exec sleep infinity""", 0, False
