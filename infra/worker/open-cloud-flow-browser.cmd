@echo off
title Social Studio Cloud Flow Browser Tunnel (127.0.0.1:6080)
echo Starting encrypted SSH tunnel to Cloud VM (34.93.75.253:6080)...
echo Opening Google Flow browser at http://127.0.0.1:6080/vnc.html?autoconnect=1^&resize=scale^&reconnect=1
echo.
echo Keep this window open while viewing Google Flow. Close this window to stop the tunnel.
echo.
start "" "http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale&reconnect=1"
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -o StrictHostKeyChecking=no -i "%USERPROFILE%\.ssh\social_studio_gcp" -L 127.0.0.1:6080:127.0.0.1:6080 studio@34.93.75.253
pause
