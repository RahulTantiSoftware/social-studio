# Social Studio — Windows Google Flow Bridge Launcher
# Launches a dedicated, persistent VISIBLE Chrome profile signed into your Google AI Pro/Ultra
# account on https://labs.google/fx/tools/flow and starts the local Flow Bridge on port 4646.

$ErrorActionPreference = "Stop"
$ChromeCandidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)
$ChromeExe = $ChromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $ChromeExe) {
    Write-Error "Google Chrome not found. Please install Chrome first."
    exit 1
}

$ProfileDir = Join-Path $env:LocalAppData "SocialStudioFlowChrome"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

Write-Host "1/2 Launching persistent visible Chrome profile for Google Flow (CDP port 9222)..." -ForegroundColor Cyan
Start-Process -FilePath $ChromeExe -ArgumentList @(
    "--remote-debugging-port=9222",
    "--user-data-dir=`"$ProfileDir`"",
    "--no-first-run",
    "--no-default-browser-check",
    "https://labs.google/fx/tools/flow"
)

Start-Sleep -Seconds 2

$env:HOST_WORKSPACES_DIR = if ($env:HOST_WORKSPACES_DIR) { $env:HOST_WORKSPACES_DIR } else { "D:\Social Studio" }
$env:FLOW_BRIDGE_PORT = if ($env:FLOW_BRIDGE_PORT) { $env:FLOW_BRIDGE_PORT } else { "4646" }
$env:FLOW_CHROME_CDP_URL = if ($env:FLOW_CHROME_CDP_URL) { $env:FLOW_CHROME_CDP_URL } else { "http://127.0.0.1:9222" }

Write-Host "2/2 Starting Google Flow Bridge on port $($env:FLOW_BRIDGE_PORT)..." -ForegroundColor Green
Write-Host "Sign in to your Google AI Pro/Ultra account in the Chrome window if prompted, then open a Flow project." -ForegroundColor Yellow
Set-Location (Join-Path $PSScriptRoot "pc-connector")
node src/flowBridge.js
