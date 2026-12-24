"""Launch our own Word process. Never attach to the active application."""
import shutil, os, subprocess, time, winreg, uuid, xml.etree.ElementTree as ET
from contextlib import contextmanager, nullcontext
from pathlib import Path
import pythoncom, win32com.client, win32process, win32gui
from word_windows import native_applications

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'apps/word-addin/dist'
KEY = r'Software\Microsoft\Office\Word\Addins\YCore.Word'
@contextmanager
def registration():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, KEY):
            raise RuntimeError('Already installed. Refusing to replace existing registration.')
    except FileNotFoundError:
        pass
    trust = 'Software\\Microsoft\\VSTO\\Security\\Inclusion\\'+str(uuid.uuid4())
    manifest = DIST/'YCore.vsto'
    rsa = ET.parse(manifest).find('.//{*}RSAKeyValue')
    public = '<RSAKeyValue><Modulus>'+rsa[0].text+'</Modulus><Exponent>'+rsa[1].text+'</Exponent></RSAKeyValue>'
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, trust) as key:
        winreg.SetValueEx(key,'Url',0,winreg.REG_SZ,manifest.as_uri())
        winreg.SetValueEx(key,'PublicKey',0,winreg.REG_SZ,public)
    try:
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, KEY) as key:
            winreg.SetValueEx(key,'Manifest',0,winreg.REG_SZ,(DIST/'YCore.vsto').as_uri()+'|vstolocal')
            winreg.SetValueEx(key,'FriendlyName',0,winreg.REG_SZ,'YCore')
            winreg.SetValueEx(key,'Description',0,winreg.REG_SZ,'YCore for Word')
            winreg.SetValueEx(key,'LoadBehavior',0,winreg.REG_DWORD,0)
        yield
    finally:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, trust)
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, KEY)

@contextmanager
def own_word():
    exe=Path(os.environ['ProgramFiles'])/'Microsoft Office/root/Office16/WINWORD.EXE'
    with open(os.devnull,'w') as sink:
        env=dict(os.environ,NO_PROXY='127.0.0.1',YCORE_TEST_NODE=shutil.which('node'),YCORE_TEST_DATA=str(ROOT/'tmp/wordbuild/test-data'),YCORE_SMOKE='1',VSTO_LOGALERTS='1',VSTO_SUPPRESSDISPLAYALERTS='1')
        p=subprocess.Popen([exe,'/w','/q'],cwd=ROOT,env=env,stdout=sink,stderr=sink)
        print('Test WINWORD',p.pid,flush=True)
        app=None
        try:
            for i in range(100):
                time.sleep(.2)
                if p.poll() is not None: break
                apps,_=native_applications(pythoncom,win32com.client,process_id=p.pid)
                if not apps: continue
                candidate=apps[0]
                try:
                    hwnd=candidate.ActiveWindow.Hwnd
                    if win32process.GetWindowThreadProcessId(hwnd)[1]!=p.pid: continue
                    if candidate.Documents.Count!=1 or candidate.ActiveDocument.Path: continue
                    app=candidate
                    break
                except pythoncom.com_error: pass
            if not app: raise RuntimeError('No isolated blank Word window')
            yield app
        finally:
            if app is not None and p.poll() is None and (app.Documents.Count==0 or (app.Documents.Count==1 and not app.ActiveDocument.Path and app.ActiveDocument.Saved)):
                app.Quit(0)
            try: p.wait(timeout=8)
            except subprocess.TimeoutExpired: print('Test instance left open for inspection',p.pid)

if __name__=='__main__':
    import sys
    conflict='--conflict' in sys.argv
    multi='--multi' in sys.argv
    audit='--audit-stop' in sys.argv or '--audit-done' in sys.argv
    mode='audit-stop' if '--audit-stop' in sys.argv else 'audit-done' if audit else 'conflict' if conflict else 'normal'
    if '--doi' in sys.argv:mode='doi'
    if '--formatting' in sys.argv:mode='formatting'
    if '--paragraphs' in sys.argv:mode='paragraphs'
    if mode=='audit-stop':os.environ['YCORE_AUDIT_STOP']='1'
    from word_fixture import fixture
    installed='--installed' in sys.argv
    with fixture(ROOT,ROOT/'tmp/wordbuild/test-data') as mock, (nullcontext() if installed else registration()), own_word() as app:
        item=app.COMAddIns.Item('YCore.Word')
        if not installed:item.Connect=True
        print('Connected',item.Connect)
        assert item.Connect
        doc=app.ActiveDocument
        second=None
        try:
            mock.formatting=mode=='formatting'
            mock.audit=audit
            body='\r'.join('Audit paragraph '+str(i) for i in range(6000 if mode=='audit-stop' else 30)) if audit else 'alpha and omega'
            mock.doi=mode=='doi'
            if mock.doi:body="References\r[1] https://doi.org/10.1038/nature14539"
            mock.paragraphs=mode=='paragraphs'
            if mock.paragraphs:body="开头原始文字\r保留这一段\r最后一句结尾"
            doc.Content.Text=body
            originalSize=doc.Content.Font.Size
            originalMargin=doc.PageSetup.TopMargin
            originalTrack=doc.TrackRevisions
            if mock.paragraphs:doc.Range(2,len(body)-2).Select()
            else:doc.Range(0,5).Select()
            test=subprocess.Popen(["powershell.exe","-NoProfile","-File",str(ROOT/"scripts/word-panel-check.ps1"),str(app.ActiveWindow.Hwnd),mode],stdout=subprocess.PIPE,text=True)
            for line in test.stdout:
                print(line.rstrip(),flush=True)
                if 'approve ready' in line:
                    if multi:
                        second=app.Documents.Add()
                        second.Content.Text='alpha in another document'
                        second.Range(0,5).Select()
                    elif conflict:doc.Range(0,5).Text='delta'
                    else:doc.Range(10,15).Select()
            assert test.wait(timeout=35)==0
            if mock.formatting:
                assert mock.count==3 and mock.verified
                assert doc.Content.Font.Size==13 and doc.Content.ParagraphFormat.LineSpacing==20
                assert abs(doc.PageSetup.TopMargin*25.4/72-30)<.1 and doc.Content.Text==body+'\r'
                assert doc.TrackRevisions==originalTrack
                doc.Undo(1)
                assert doc.Content.Font.Size==originalSize and abs(doc.PageSetup.TopMargin-originalMargin)<.1
                print("One-time approval, format readback and Undo OK")
                sys.exit(0)
            if mock.paragraphs:
                assert mock.count==3 and mock.verified
                assert doc.Revisions.Count==4 and doc.Paragraphs.Count==3
                changes=[(rev.Type,rev.Range.Text) for rev in doc.Revisions]
                assert sorted(changes)==sorted([(1,'修订后的文字'),(2,'原始文字'),(1,'修订后的末句'),(2,'最后一句')])
                assert '保留这一段' in doc.Content.Text and '修改中间段' not in doc.Content.Text
                doc.Undo(1)
                assert doc.Content.Text==body+'\r' and doc.Revisions.Count==0
                doc.Redo(1)
                doc.Revisions.AcceptAll()
                assert doc.Content.Text=="开头修订后的文字\r保留这一段\r修订后的末句结尾\r"
                body=doc.Content.Text.strip()
                print('Multi-paragraph selection + checkbox subset + grouped undo OK')
                sys.exit(0)
            if mock.doi:
                assert mock.count==2 and mock.verified and doc.Content.Text==body+'\r'
                print('Crossref + Word + approval OK')
                sys.exit(0)
            if audit:
                assert mock.count==(1 if mode=='audit-stop' else 2),mock.count
                assert doc.Content.Text==body+'\r'
                assert doc.Revisions.Count==0
                print('Read-only audit verified',mode)
                sys.exit(0)
            assert mock.count==3, mock.count
            if conflict:
                assert doc.Content.Text=='delta and omega\r' and doc.Revisions.Count==0
                print('Concurrent edit protected OK')
                sys.exit(0)
            if multi:
                assert second.Content.Text=='alpha in another document\r'
                second.Close(0)
                second=None
                print('Second document unchanged')
            assert doc.Revisions.Count>=1
            assert 'bravo' in doc.Content.Text
            assert 'omega' in doc.Content.Text
            doc.Undo(1)
            assert doc.Content.Text=='alpha and omega\r',repr(doc.Content.Text)
            print('Selection lock + tracked replacement + Undo OK')
        finally:
            if second is not None and second.Content.Text=='alpha in another document\r':second.Close(0)
            if not installed:item.Connect=False
            if doc.Content.Text.strip()==body or doc.Content.Text.strip() in ('alpha and omega','bravo and omega','alphabravo and omega','delta and omega'):
                doc.Saved=True
