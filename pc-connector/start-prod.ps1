param(
    [Parameter(Mandatory=$true)]
    [string]$ConnectorToken,
    [string]$Domain = "studio.rivaanshprep.com",
    [string]$PcName = $env:COMPUTERNAME
)

$env:SERVER_WS_URL = "wss://$Domain/ws/connector"
$env:CONNECTOR_TOKEN = $ConnectorToken
$env:PC_NAME = $PcName

Write-Host "Starting Social Studio PC Connector -> $env:SERVER_WS_URL (PC: $PcName)" -ForegroundColor Cyan
Set-Location $PSScriptRoot
npm start
