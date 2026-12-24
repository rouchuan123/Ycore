# Isolated tests. No Microsoft redistributable is executed and the real installation is not replaced.
param([switch]$Full,[switch]$WordProbe)
$ErrorActionPreference='Stop'
$env:PYTHONUTF8='1'
Push-Location (Split-Path $PSScriptRoot)
try {
    $work=New-Item -ItemType Directory -Path ("tmp/installer-check-"+[guid]::NewGuid().ToString("N"))
    $exe=Join-Path $work.FullName 'checks.exe'
    $sources=(Get-ChildItem installer/*.cs).FullName
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:exe /platform:x64 /codepage:65001 /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Xml.Linq.dll "/out:$exe" $sources "$PSScriptRoot\InstallerChecks.cs" '/main:YCore.Setup.Program.Checks'
    if($LASTEXITCODE){throw 'Installer test compilation failed'}
    & $exe $work.FullName
    if($LASTEXITCODE){throw 'Prerequisite or installer UI check failed'}
    $options=@()
    if($Full){$options+='--full'}
    .venv/Scripts/python.exe scripts/word-location-test.py @options
    if($LASTEXITCODE){throw 'Isolated installer regression failed'}
    if($WordProbe){
        .venv/Scripts/python.exe scripts/word-installer-probe.py
        if($LASTEXITCODE){throw 'Temporary add-in check failed'}
    }
}finally{Pop-Location}
