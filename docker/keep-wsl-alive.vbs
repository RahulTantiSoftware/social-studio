' Keeps WSL2 Ubuntu-24.04 (Docker + social-studio-worker) awake permanently in background.
' Self-healing loop: if WSL2 ever resets, wakes from sleep, or crashes, it auto-restarts within 5 seconds!
Set WshShell = CreateObject("WScript.Shell")
Do While True
    WshShell.Run "wsl.exe -d Ubuntu-24.04 -- bash -lc ""exec sleep infinity""", 0, True
    WScript.Sleep 5000
Loop
