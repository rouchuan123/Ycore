$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $projectRoot
try {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '请先安装 Node.js 22.19 或更新版本。' }
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw '请先安装 Python 3.11 或更新版本。' }
    $localPython = Join-Path $projectRoot '.venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $localPython)) {
        python -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw '创建 Python 环境失败。' }
    }
    & $localPython -m pip install -e './python/word-mcp[test]'
    if ($LASTEXITCODE -ne 0) { throw '安装 Word MCP 失败。' }
    npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw '安装 Node 依赖失败。' }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw '构建失败。' }
    Write-Host '安装完成。运行 scripts/start-local.ps1 启动工作台。'
} finally { Pop-Location }
