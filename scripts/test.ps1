param([string]$Report,[switch]$LiveWord)
$ErrorActionPreference='Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    npm.cmd run build
    if($LASTEXITCODE){throw 'Build failed'}
    npm.cmd test
    if($LASTEXITCODE){throw 'Unit tests failed'}
    node scripts/word-recovery-smoke.mjs
    if($LASTEXITCODE){throw 'Runtime integration failed'}
    if($LiveWord -or $Report){
        if(!$Report){throw 'Specify -Report with a disposable full report path'}
        $env:PYTHONUTF8='1'
        .venv/Scripts/python.exe scripts/word-report-equations.py $Report
        if($LASTEXITCODE){throw 'Native Word equation regression failed'}
        if($LiveWord){
            if(!$env:YCORE_LIVE_CONFIG){throw 'Set YCORE_LIVE_CONFIG first'}
            $output="tmp/verified-$([guid]::NewGuid())"
            .venv/Scripts/python.exe scripts/word-report-equations.py $Report --live --preview $output
            if($LASTEXITCODE){throw 'Agent regression failed'}
            $result=Get-ChildItem -LiteralPath $output -Filter *.docx
            .venv/Scripts/python.exe scripts/word-report-equations.py $result.FullName --audit-result
            if($LASTEXITCODE){throw 'Reopened format audit failed'}
        }
    }
} finally {Pop-Location}
