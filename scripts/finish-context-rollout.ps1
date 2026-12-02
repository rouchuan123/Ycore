param([switch]$RestartBackend, [switch]$CleanTestData)
$ErrorActionPreference='Stop'
$projectRoot=[System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if($RestartBackend) {
    $sessions=(Invoke-RestMethod 'http://127.0.0.1:3210/api/sessions').sessions
    if($sessions | Where-Object { $_.activeRun -or $_.lastRun.status -eq 'running' }) {
        throw '工作台仍有运行中任务，请等待结束后重试。'
    }
    $listener=Get-NetTCPConnection -LocalPort 3210 -State Listen
    $backend=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    if($backend.CommandLine -notmatch 'apps[/\\]agent-server[/\\]dist[/\\]index.js') {
        throw '3210 端口对应进程不是预期后端，已停止。'
    }
    $node=$backend.ExecutablePath
    Stop-Process -Id $backend.ProcessId
    foreach($flag in @('STRUCTURE','BUDGET','RETRIEVAL','REVIEW')) {
        [Environment]::SetEnvironmentVariable('YCORE_CONTEXT_'+$flag,'1','Process')
    }
    $env:YCORE_PORT='3210'
    $env:YCORE_DATA_DIR=Join-Path $projectRoot '.ycore-web'
    Start-Process -FilePath $node -ArgumentList 'apps/agent-server/dist/index.js' -WorkingDirectory $projectRoot -WindowStyle Hidden
    $health=$null
    for($i=0;$i -lt 30;$i++) {
        try { $health=Invoke-RestMethod 'http://127.0.0.1:3210/api/health'; break } catch { Start-Sleep -Milliseconds 300 }
    }
    if(-not $health.ok) { throw '后端未通过启动检查。' }
    foreach($flag in @('structure','budget','retrieval','review')) {
        if($health.context.$flag -ne $true) { throw "阶段未启用：$flag" }
    }
    $health | ConvertTo-Json
}
if($CleanTestData) {
    $testRoot=[System.IO.Path]::GetFullPath((Join-Path $projectRoot 'tmp'))
    $names=@('context-acceptance','context-wps-acceptance','context-wps-browser','context-benchmark-fixture','context-wps-pytest')
    $names+=1..13 | ForEach-Object { 'context-pytest-'+$_ }
    foreach($name in $names) {
        $target=Join-Path $testRoot $name
        if(-not (Test-Path -LiteralPath $target)) { continue }
        $resolved=(Resolve-Path -LiteralPath $target).Path
        if(-not $resolved.StartsWith($testRoot+'\',[System.StringComparison]::OrdinalIgnoreCase)) { throw '目标越出测试目录。' }
        $item=Get-Item -LiteralPath $resolved
        if($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { throw '测试目录是链接，拒绝递归删除。' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
        Write-Output "已清理 $name"
    }
}
