# Build and exercise an isolated current-user installation.
# Requires Word to be closed and refuses to replace existing installations.
param([switch]$UseExistingPackage,[switch]$CheckPublicDoi)
$ErrorActionPreference='Stop'
$env:PYTHONUTF8='1'
$env:NO_PROXY='127.0.0.1'
Push-Location (Split-Path $PSScriptRoot)
try {
    $root="$env:LOCALAPPDATA\YCore\Addin"
    $reg='HKCU:\Software\Microsoft\Office\Word\Addins\YCore.Word'
    $trust='HKCU:\Software\Microsoft\VSTO\Security\Inclusion\39dcd084-7284-49cb-b665-88cb1bba2678'
    $product='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\YCoreWord'
    foreach($key in @($reg,$trust,$product,"$root/current","$root/YCore-Remove.exe")){
        if(Test-Path $key){throw 'Existing installation detected. No changes made.'}
    }
    if(Get-Process WINWORD -ErrorAction SilentlyContinue){throw 'Close Word before running release tests'}
    if(!$UseExistingPackage){./scripts/package-word.ps1}
    $setup="$pwd\outputs\Word\YCore-Setup-v0.3.0.exe"
    function Invoke-YCoreTestInstaller([string[]]$Options,[int]$Expected=0){
        $p=Start-Process -FilePath $setup -ArgumentList $Options -PassThru -Wait
        if($p.ExitCode -ne $Expected){throw "Unexpected installer exit $($p.ExitCode)"}
    }
    Invoke-YCoreTestInstaller @('/quiet')
    $version=Get-Content "$root/current"
    try{
        $before=Get-ItemPropertyValue $reg Manifest
        $locked=[System.IO.File]::Open("$root/current",'Open','Read','Read')
        try{Invoke-YCoreTestInstaller @('/quiet') 3}finally{$locked.Dispose()}
        if((Get-Content "$root/current") -ne $version -or (Get-ItemPropertyValue $reg Manifest) -ne $before){
            throw 'Failed upgrade did not roll back'
        }
        Write-Output 'Failed upgrade preserved previous registration'
        Invoke-YCoreTestInstaller @('/quiet')
        $old=$version
        $version=Get-Content "$root/current"
        if($version -eq $old -or (Test-Path "$root/$old")){throw 'Upgrade cleanup failed'}
        $modes=@('normal','--conflict','--multi','--audit-done','--paragraphs','--formatting')
        if($CheckPublicDoi){$modes+='--doi'}
        foreach($mode in $modes){
            .venv/Scripts/python.exe scripts/word-host-smoke.py --installed $mode
            if($LASTEXITCODE){throw "Word smoke failed $mode"}
        }
    }finally{
        if((Get-Content "$root/current") -ne $version){throw 'Active installation changed. Refusing to remove.'}
        Invoke-YCoreTestInstaller @('/quiet','/remove')
        foreach($key in @($reg,$trust,$product,"$root/current","$root/$version","$root/YCore-Remove.exe")){
            if(Test-Path $key){throw "Unexpected residual item $key"}
        }
    }
}finally{Pop-Location}
