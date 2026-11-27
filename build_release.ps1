# Run on Windows PC whenever you want to rebuild release/social-studio.jar before git push!
$ErrorActionPreference = "Stop"

Write-Host "1/3 Building Next.js static PWA..." -ForegroundColor Cyan
Set-Location "$PSScriptRoot\web"
$env:NEXT_PUBLIC_API_URL = ""
if (Test-Path "out") { Remove-Item -Recurse -Force "out" }
npm run build
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Host "2/3 Bundling PWA into Spring Boot static resources..." -ForegroundColor Cyan
$staticDir = "$PSScriptRoot\server\src\main\resources\static"
if (Test-Path $staticDir) { Remove-Item -Recurse -Force $staticDir }
New-Item -ItemType Directory -Force -Path $staticDir | Out-Null
Copy-Item -Recurse -Force "$PSScriptRoot\web\out\*" $staticDir

Write-Host "3/3 Packaging release/social-studio.jar..." -ForegroundColor Cyan
Set-Location "$PSScriptRoot\server"
.\mvnw.cmd package -DskipTests
if ($LASTEXITCODE -ne 0) { exit 1 }

New-Item -ItemType Directory -Force -Path "$PSScriptRoot\release" | Out-Null
Copy-Item -Force "$PSScriptRoot\server\target\server-0.0.1-SNAPSHOT.jar" "$PSScriptRoot\release\social-studio.jar"
Write-Host "Done! release\social-studio.jar is ready to commit & push." -ForegroundColor Green
