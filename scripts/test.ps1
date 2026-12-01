param([switch]$LiveWord)
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $projectRoot
try {
    npm.cmd test
    if ($LASTEXITCODE -ne 0) { throw '后端测试失败。' }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw '构建失败。' }
    if ($LiveWord) { $env:YCORE_TEST_WORD = '1' }
    & (Join-Path $projectRoot '.venv\Scripts\python.exe') -m pytest -p no:faulthandler -c python/word-mcp/pyproject.toml python/word-mcp/tests -q
    if ($LASTEXITCODE -ne 0) { throw 'Word MCP 测试失败。' }
} finally { Pop-Location }
