"""Use only synthetic data, a temporary current-user registry key and disposable directories."""
from pathlib import Path
import tempfile, os, subprocess, winreg, uuid, re, zipfile, sys, hashlib, ctypes

root = Path(__file__).resolve().parents[1]
token = uuid.uuid4().hex
key = 'Software\\YCoreTest' + token
def reg(name, value):
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key+'\\'+name) as k:
        return winreg.QueryValueEx(k, value)[0]
def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()

with tempfile.TemporaryDirectory(prefix='yc-') as tmp, tempfile.TemporaryDirectory(dir=root/'tmp',prefix='yc-') as test:
    source=Path(tmp)/'legacy'
    target=Path(test)/'安装 目录'
    code=(root/'installer/Setup.cs').read_text(encoding='utf8')
    code=code.replace('            RequireWordClosed();','').replace('            EnsureComponents(Dependencies,InstallComponent);','')
    assert 'RequireWordClosed();' not in code and 'EnsureComponents(Dependencies,InstallComponent);' not in code
    code=code.replace('YCoreWordInstaller','YCoreInstallerTest'+token)
    code=code.replace('VerifyWord(dir);','if(File.Exists(Path.Combine(Home,"simulate-failure")))throw new IOException("Simulated load failure");')
    if '--full' not in sys.argv:code=code.replace('                    VerifyPayload(dir);','')
    for name in ['Product','Inclusion','Addin']:
        code,count=re.subn('const string '+name+'=.*?;',lambda _: 'const string '+name+'=@"'+key+'\\'+name+'";',code)
        assert count==1
    location=(root/'installer/Location.cs').read_text(encoding='utf8')
    location,count=re.subn('static readonly string DefaultHome=.*?;',lambda _:'static readonly string DefaultHome=@"'+str(source)+'";',location)
    assert count==1 and 'SpecialFolder.LocalApplicationData' not in location
    a=Path(tmp)/'Setup.cs'
    b=Path(tmp)/'Location.cs'
    a.write_text(code.replace('e.GetType().Name+" "+e.HResult+" "+e.Message','e.ToString()'),encoding='utf8')
    b.write_text(location,encoding='utf8')
    archive=root/'tmp/wordbuild/payload.zip'
    if '--full' not in sys.argv:
        small=Path(tmp)/'sample.zip'
        with zipfile.ZipFile(archive) as z,zipfile.ZipFile(small,'w') as out:
            for n in ['YCore.vsto','YCore.dll',max(z.namelist(),key=len)]:
                out.writestr(n,z.read(n))
        archive=small
    exe=Path(tmp)/'test.exe'
    subprocess.run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/target:winexe','/platform:x64','/codepage:65001','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Xml.Linq.dll','/resource:'+str(archive)+',payload.zip','/out:'+str(exe),str(a),str(b),str(root/'installer/Prerequisites.cs'),str(root/'installer/Verification.cs')],check=True)
    def run(*args,expected=0):
        proc=subprocess.run([exe,'/quiet',*args],env=dict(os.environ,TMP=tmp,TEMP=tmp),timeout=360)
        log=Path(tmp)/'YCore-setup-error.log'
        assert proc.returncode==expected,(proc.returncode,expected,args,log.read_text('utf8') if log.exists() else '')
    def active(home):
        version=(home/'Addin/current').read_text()
        assert (home/'Addin'/version/'YCore.dll').exists()
        assert version in reg('Addin','Manifest')
        assert reg('Product','InstallHome')==str(home)
        return version
    try:
        run()
        first=active(source)
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,key+'\\Product',0,winreg.KEY_SET_VALUE) as k:
            winreg.DeleteValue(k,'InstallHome') # previous installer did not register this field
        data=['Word/settings.json','Word/word.sqlite','Word/word.sqlite-wal','Word/credentials.json','Word/sessions/history.jsonl','WebView/EBWebView/config']
        for item in data:
            path=source/item
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(os.urandom(256))
        hashes=[digest(source/p) for p in data]
        print('Legacy source prepared on',source.drive,flush=True)
        target.mkdir()
        (target/'unrelated.txt').write_text('keep')
        run('/dir='+str(target),expected=3)
        assert (target/'unrelated.txt').read_text()=='keep'
        (target/'unrelated.txt').unlink()
        run('/dir='+str(target))
        second=active(target)
        assert second!=first and not (source/'Addin/current').exists()
        assert hashes==[digest(target/p) for p in data]==[digest(source/p) for p in data]
        print('Migrated to',target.drive,'with matching data and original backup',flush=True)
        if '--full' not in sys.argv:
            create=ctypes.windll.kernel32.CreateFileW
            create.restype=ctypes.c_void_p
            lock=create(str(target/'Addin/current'),0x80000000,1,None,3,0,None)
            assert lock!=ctypes.c_void_p(-1).value
            try:run(expected=3)
            finally:ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(lock))
            assert active(target)==second
            print('Locked upgrade rollback OK',flush=True)
        run()
        assert active(target)!=second and not (target/'Addin'/second).exists()
        assert hashes==[digest(target/p) for p in data]
        for damaged in ['YCore.dll','YCore.vsto']:
            old=active(target)
            (target/'Addin'/old/damaged).unlink()
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER,key+'\\Addin',0,winreg.KEY_SET_VALUE) as k:
                winreg.SetValueEx(k,'LoadBehavior',0,winreg.REG_DWORD,2)
            run('/repair')
            assert active(target)!=old and reg('Addin','LoadBehavior')==3
            assert hashes==[digest(target/p) for p in data]
        old=active(target)
        (target/'simulate-failure').touch()
        run('/repair',expected=3)
        assert active(target)==old and reg('Addin','LoadBehavior')==3
        assert hashes==[digest(target/p) for p in data]
        (target/'simulate-failure').unlink()
        (target/'Addin/current').unlink()
        run('/repair')
        assert active(target)!=old
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER,key+'\\Addin')
        run('/repair')
        assert reg('Addin','LoadBehavior')==3 and active(target)
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER,key+'\\Product')
        run('/repair')
        assert active(target) and hashes==[digest(target/p) for p in data]
        print('Repair of missing files, registration, marker and failed startup rollback OK',flush=True)
        run('/remove')
        assert not (target/'Addin/current').exists()
        assert hashes==[digest(target/p) for p in data]
        print('Custom path remembered, upgrade and uninstall preserve data OK',flush=True)
    finally:
        for suffix in ['\\Addin','\\Inclusion','\\Product','']:
            try:winreg.DeleteKey(winreg.HKEY_CURRENT_USER,key+suffix)
            except FileNotFoundError:pass
