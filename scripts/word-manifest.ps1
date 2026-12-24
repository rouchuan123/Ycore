# Windows PowerShell uses the .NET Framework ClickOnce signing implementation.
param([Parameter(Mandatory=$true)][string]$Folder)
$ErrorActionPreference='Stop'
$assembly=[Reflection.Assembly]::LoadWithPartialName('Microsoft.Build.Tasks.v4.0')
$manifestType=$assembly.GetType('System.Deployment.Internal.CodeSigning.SignedCmiManifest2')
$signerType=$assembly.GetType('System.Deployment.Internal.CodeSigning.CmiManifestSigner2')
$flags=[Reflection.BindingFlags]'Instance,Public,NonPublic,CreateInstance'
function New-SigningObject($type,$values){[Activator]::CreateInstance($type,$flags,$null,$values,$null)}
if ($env:YCORE_SIGNING_THUMBPRINT) {
    $cert=Get-Item "Cert:\CurrentUser\My\$env:YCORE_SIGNING_THUMBPRINT"
    $key=$cert.PrivateKey
} else {
    # Local test build only. No trust store changes or key files.
    $parameters=[Security.Cryptography.CspParameters]::new(24)
    $parameters.KeyContainerName="YCore-"+[Guid]::NewGuid().ToString("N")
    $key=[Security.Cryptography.RSACryptoServiceProvider]::new(2048,$parameters)
    $key.PersistKeyInCsp=$false
    $request=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=YCore Local Development',$key,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $eku=[Security.Cryptography.OidCollection]::new()
    [void]$eku.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
    $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($eku,$false))
    $cert=$request.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1),[DateTimeOffset]::Now.AddYears(1))
}
$signer=New-SigningObject $signerType @($key,$cert,$true)
function Write-SignedManifest($file,$body){
    $xml=[xml]("<?xml version='1.0' encoding='utf-8'?><asmv1:assembly xmlns:asmv1='urn:schemas-microsoft-com:asm.v1' xmlns='urn:schemas-microsoft-com:asm.v2' xmlns:b='urn:schemas-microsoft-com:asm.v2' xmlns:ds='http://www.w3.org/2000/09/xmldsig#' manifestVersion='1.0'>"+$body+"</asmv1:assembly>")
    $xml.PreserveWhitespace=$true; $signed=New-SigningObject $manifestType @($xml,$true)
    $manifestType.GetMethod("Sign",52,$null,[type[]]@($signerType),$null).Invoke($signed,@($signer))
    $stream=[IO.File]::Create("$Folder\$file")
    try { $xml.Save($stream) } finally { $stream.Dispose() }
    return $xml.DocumentElement.FirstChild.OuterXml.Replace("asmv1:assemblyIdentity","assemblyIdentity") -replace ' xmlns:asmv1="[^"]+"',''
}
function Get-DependencyXml($file,$identity){
    $path="$Folder\$file"
    $digest=[Convert]::ToBase64String([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($path)))
    $size=(Get-Item $path).Length
    $hash="<hash><ds:Transforms><ds:Transform Algorithm='urn:schemas-microsoft-com:HashTransforms.Identity'/></ds:Transforms><ds:DigestMethod Algorithm='http://www.w3.org/2000/09/xmldsig#sha256'/><ds:DigestValue>$digest</ds:DigestValue></hash>"
    if(!$identity){return "<file name='$file' size='$size'>$hash</file>"}
    return "<dependency><dependentAssembly dependencyType='install' codebase='$file' size='$size'>$identity$hash</dependentAssembly></dependency>"
}
$deps=''
foreach($file in @('YCore.dll','Microsoft.Office.Tools.Common.v4.0.Utilities.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll')){
    $info=[Reflection.AssemblyName]::GetAssemblyName("$Folder\$file")
    $token=[BitConverter]::ToString($info.GetPublicKeyToken()).Replace('-','').ToLower()
    $attr=if($token){"publicKeyToken='$token'"}else{''}
    $id="<assemblyIdentity name='$($info.Name)' version='$($info.Version)' language='neutral' processorArchitecture='msil' $attr/>"
    if($file -eq 'YCore.dll'){$entry=$id}
    $deps+=Get-DependencyXml $file $id
}
$deps+=Get-DependencyXml 'WebView2Loader.dll' ''
$appId=Write-SignedManifest 'YCore.dll.manifest' @"
<asmv1:assemblyIdentity name="YCore.dll" version="1.0.0.0" publicKeyToken="0000000000000000" language="neutral" processorArchitecture="msil" type="win32"/>
<asmv1:description>YCore for Word</asmv1:description>
<application/><entryPoint><customHostSpecified xmlns="urn:schemas-microsoft-com:clickonce.v1"/></entryPoint>
<trustInfo><security><applicationRequestMinimum><PermissionSet Unrestricted="true" ID="Custom" SameSite="site"/><defaultAssemblyRequest permissionSetReference="Custom"/></applicationRequestMinimum></security></trustInfo>
<dependency><dependentAssembly dependencyType="preRequisite"><assemblyIdentity name="Microsoft.Windows.CommonLanguageRuntime" version="4.0.30319.0"/></dependentAssembly></dependency>
$deps
<vstav3:addIn xmlns:vstav3="urn:schemas-microsoft-com:vsta.v3">
<vstav3:entryPointsCollection><vstav3:entryPoints><vstav3:entryPoint class="YCore.ThisAddIn">$entry</vstav3:entryPoint></vstav3:entryPoints></vstav3:entryPointsCollection>
<vstav3:update enabled="false"/>
<vstav3:application><vstov4:customizations xmlns:vstov4="urn:schemas-microsoft-com:vsto.v4"><vstov4:customization>
<vstov4:appAddIn application="Word" loadBehavior="3" keyName="YCore.Word">
<vstov4:friendlyName>YCore</vstov4:friendlyName><vstov4:description>YCore for Word</vstov4:description>
</vstov4:appAddIn></vstov4:customization></vstov4:customizations></vstav3:application></vstav3:addIn>
"@
$dep=Get-DependencyXml 'YCore.dll.manifest' $appId
$null=Write-SignedManifest 'YCore.vsto' @"
<asmv1:assemblyIdentity name="YCore.vsto" version="1.0.0.0" publicKeyToken="0000000000000000" language="neutral" processorArchitecture="msil"/>
<asmv1:description b:publisher="YCore" b:product="YCore for Word"/>
<deployment install="false"/>
<compatibleFrameworks xmlns="urn:schemas-microsoft-com:clickonce.v2"><framework targetVersion="4.8" profile="Full" supportedRuntime="4.0.30319"/></compatibleFrameworks>
$dep
"@






