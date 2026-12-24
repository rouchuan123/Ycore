"""Load the release DLL with a disposable Word registration. Do not replace the user's add-in."""
import os,subprocess,tempfile,uuid,zipfile,winreg
from pathlib import Path
root=Path(__file__).resolve().parents[1]
alias='YCoreTest.'+uuid.uuid4().hex[:12]
key=r'Software\Microsoft\Office\Word\Addins'+'\\'+alias
trust=r'Software\Microsoft\VSTO\Security\Inclusion'+'\\'+str(uuid.uuid4())
with tempfile.TemporaryDirectory(dir=root/'tmp',prefix='verify-') as temp:
    temp=Path(temp)
    target=temp/'Addin'/uuid.uuid4().hex
    target.mkdir(parents=True)
    with zipfile.ZipFile(root/'tmp/wordbuild/payload.zip') as z:z.extractall(target)
    manifest=temp/'manifest.ps1'
    manifest.write_text((root/'scripts/word-manifest.ps1').read_text('utf8').replace('keyName="YCore.Word"',f'keyName="{alias}"'),encoding='utf-8-sig')
    subprocess.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',str(manifest),str(target)],check=True)
    code=(root/'installer/Setup.cs').read_text('utf8')
    code=code.replace(r'Software\Microsoft\Office\Word\Addins\YCore.Word',key).replace(r'Software\Microsoft\VSTO\Security\Inclusion\39dcd084-7284-49cb-b665-88cb1bba2678',trust)
    code=code.replace(r'Software\Microsoft\Windows\CurrentVersion\Uninstall\YCoreWord','Software\\'+alias)
    assert all(k in code for k in [key,trust,'Software\\'+alias])
    src=temp/'probe.cs'
    src.write_text(code+"""
namespace YCore.Setup {
 static partial class Program {
   public static class Probe {
     public static int Main(string[] args){
       try{
         Root=Path.GetDirectoryName(args[0]);
         Status=Console.WriteLine;
         VerifyPayload(args[0]);
         Register(args[0]);
         VerifyWord(args[0]);
         Console.WriteLine("Word startup verified");
         return 0;
       }catch(Exception e){Console.WriteLine(e.Message);return 1;}
     }
   }
 }
}""",encoding='utf8')
    exe=temp/'probe.exe'
    subprocess.run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/target:exe','/platform:x64','/codepage:65001','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Xml.Linq.dll','/main:YCore.Setup.Program.Probe','/out:'+str(exe),str(src),*[str(root/'installer'/f) for f in ('Location.cs','Prerequisites.cs','Verification.cs')]],check=True)
    try:
        subprocess.run([exe,target],check=True,timeout=155)
    finally:
        for k in (key,trust,'Software\\'+alias):
            try:winreg.DeleteKey(winreg.HKEY_CURRENT_USER,k)
            except FileNotFoundError:pass

