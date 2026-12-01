param([int]$Port = 3210, [switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ($Port -lt 1024 -or $Port -gt 65535) { throw '端口必须在 1024 到 65535 之间。' }
$server = Join-Path $projectRoot 'apps\agent-server\dist\index.js'
if (-not (Test-Path -LiteralPath $server)) { throw '请先运行 scripts/install-local.ps1。' }
$env:YCORE_PORT = "$Port"
Push-Location -LiteralPath $projectRoot
try {
    if ($OpenBrowser) { Start-Process "http://127.0.0.1:$Port" }
    node $server
    if ($LASTEXITCODE -ne 0) { throw '服务退出，请检查上方错误信息。' }
} finally { Pop-Location }
