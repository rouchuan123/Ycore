param([switch]$HostOnly,[switch]$Probe)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$cache=Join-Path $root tmp/wordbuild
$out=Join-Path $root apps/word-addin/dist
New-Item -Type Directory -Force $cache,$out | Out-Null
function Expand-Dependency($name,$url,$digest){
    $zip=Join-Path $cache "$name.zip"
    if(!(Test-Path $zip)){curl.exe -fLsS $url -o $zip}
    if((Get-FileHash $zip).Hash -ne $digest){throw "$name download invalid"}
    if(!(Test-Path "$cache/$name")){Expand-Archive $zip "$cache/$name"}
}
$hash='e30855fc503450c77316be751071721093e9f760e016077cb2c66f819dec5dbf'
Expand-Dependency Vsto.BuildTools "https://download.visualstudio.microsoft.com/download/pr/a598ff6d-373f-45b1-bee0-d0518ea3b9d3/$hash/Microsoft.VisualStudio.Vsto.BuildTools.vsix" $hash
Expand-Dependency web 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/microsoft.web.webview2.1.0.3537.50.nupkg' '5EA526BBD728ADDA0DA4D31219267E96460494A427E4894C4E09D9F320F4B9AA'
$refs="$cache/Vsto.BuildTools/Contents/Common7/IDE/ReferenceAssemblies/v4.0"
$web="$cache/web/lib/net462"
$pia="$env:WINDIR/assembly/GAC_MSIL"
$files=@("$pia/office/15.0.0.0__71e9bce111e9429c/office.dll","$pia/Microsoft.Office.Interop.Word/15.0.0.0__71e9bce111e9429c/Microsoft.Office.Interop.Word.dll")
$files+=@('Microsoft.Office.Tools','Microsoft.Office.Tools.Common','Microsoft.Office.Tools.Word','Microsoft.Office.Tools.Common.v4.0.Utilities','Microsoft.VisualStudio.Tools.Applications.Runtime','Microsoft.Office.Tools.v4.0.Framework') | ForEach-Object {"$refs/$_.dll"}
$files+="$web/Microsoft.Web.WebView2.Core.dll","$web/Microsoft.Web.WebView2.WinForms.dll"
$arguments=$files | ForEach-Object {"/r:$_"}
$arguments+="/resource:$root\assets\YCore.ico,YCore.ico"
Copy-Item "$refs/Microsoft.Office.Tools.Common.v4.0.Utilities.dll","$web/Microsoft.Web.WebView2.Core.dll","$web/Microsoft.Web.WebView2.WinForms.dll","$cache/web/runtimes/win-x64/native/WebView2Loader.dll" $out -Force
if($Probe){$arguments+="/define:WORD_PROBE";$arguments+="$PSScriptRoot\WordProbe.cs"}
& "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:library /optimize+ /codepage:65001 "/out:$out/YCore.dll" @arguments /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Xml.Linq.dll (Get-ChildItem "$root/apps/word-addin/*.cs").FullName
if($LASTEXITCODE){throw 'Word build failed'}

powershell.exe -NoProfile -File "$PSScriptRoot/word-manifest.ps1" -Folder $out
if($LASTEXITCODE){throw 'Manifest generation failed'}
if($HostOnly){return}
Push-Location "$root/apps/word-panel"
try {
    & "$root/node_modules/.bin/tsc.cmd" --noEmit
    if($LASTEXITCODE){throw 'Panel type check failed'}
    & "$root/node_modules/.bin/vite.cmd" build word --outDir "$out/ui" --emptyOutDir
    if($LASTEXITCODE){throw 'Panel build failed'}
} finally { Pop-Location }







