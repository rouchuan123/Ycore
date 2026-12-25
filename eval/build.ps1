$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
$pia="$env:WINDIR/assembly/GAC_MSIL"
$interop="$pia/Microsoft.Office.Interop.Word/15.0.0.0__71e9bce111e9429c/Microsoft.Office.Interop.Word.dll"
$office="$pia/office/15.0.0.0__71e9bce111e9429c/office.dll"
$src=(Get-ChildItem apps/word-addin/*.cs -Exclude Runtime.cs,PanelBridge.cs,Host.cs).FullName
New-Item -Type Directory -Force tmp/eval | Out-Null
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /platform:x64 /target:exe /optimize+ /codepage:65001 /out:tmp/eval/WordHost.exe "/r:$interop" "/r:$office" /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Xml.Linq.dll @src "$PSScriptRoot\WordHost.cs"
if($LASTEXITCODE){throw 'Word Eval host build failed'}
