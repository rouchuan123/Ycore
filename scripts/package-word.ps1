param([switch]$RefreshPackages)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$cache=Join-Path $root tmp/wordbuild
$stage=Join-Path $cache stage-word
Push-Location $root
try {
    if((node -v) -ne 'v24.15.0'){throw 'Build requires Node 24.15.0 x64 and matching license'}
    & "$PSScriptRoot/build-word.ps1"
    $emitted = & "$root/node_modules/.bin/tsc.cmd" -p apps/agent-server --listEmittedFiles
    if($LASTEXITCODE){$emitted | Write-Output; throw 'Runtime build failed'}
    $emitted | Where-Object { $_ -like 'TSFILE: *.js' } | ForEach-Object { Split-Path $_.Substring(8) -Leaf } | Set-Content "$cache/runtime-files.txt" -Encoding utf8
    $lock=(Get-FileHash package-lock.json).Hash
    if($RefreshPackages -or !(Test-Path "$stage/.lock-id") -or (Get-Content "$stage/.lock-id") -ne $lock){
        New-Item -ItemType Directory -Force "$stage/apps/agent-server","$stage/apps/word-panel" | Out-Null
        Copy-Item package.json,package-lock.json $stage
        Copy-Item apps/agent-server/package.json "$stage/apps/agent-server/"
        Copy-Item apps/word-panel/package.json "$stage/apps/word-panel/"
        Push-Location $stage
        try{
            npm.cmd ci --workspace @ycore/agent-server --omit=dev --ignore-scripts --no-audit --no-fund --prefer-offline
            if($LASTEXITCODE){throw 'Dependency staging failed'}
            $lock|Set-Content .lock-id
        } finally {Pop-Location}
    }
    if(!(Test-Path "$cache/node-LICENSE")){
        curl.exe -fsSL 'https://api.github.com/repos/nodejs/node/contents/LICENSE?ref=v24.15.0' -H 'Accept: application/vnd.github.raw+json' -o "$cache/node-LICENSE"
    }
    python scripts/package-word.py
    if($LASTEXITCODE){throw 'Packaging failed'}
    New-Item -ItemType Directory -Force outputs/Word |Out-Null
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:winexe "/win32icon:$root\assets\YCore.ico" /platform:x64 /optimize+ /codepage:65001 /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Xml.Linq.dll "/resource:$cache\payload.zip,payload.zip" "/out:$root\outputs\Word\YCore-Setup-v0.2.1.exe" "$root\installer\Setup.cs" "$root\installer\Location.cs" "$root\installer\Prerequisites.cs" "$root\installer\Verification.cs"
    if($LASTEXITCODE){throw 'Installer build failed'}
    $digest=Get-FileHash outputs/Word/YCore-Setup-v0.2.1.exe
    "$($digest.Hash)  YCore-Setup-v0.2.1.exe" | Set-Content outputs/Word/SHA256-v0.2.1.txt -Encoding ascii
    $digest
} finally {Pop-Location}
