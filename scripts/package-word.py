"""Create an explicit release payload, never archive the workspace."""
import hashlib, os, sys, zipfile, shutil
from pathlib import Path
root=Path(__file__).resolve().parents[1]
cache=root/'tmp/wordbuild'
dist=root/'apps/word-addin/dist'
modules=cache/'stage-word/node_modules'
web=cache/'web'
assert (modules/'@earendil-works/pi-coding-agent/package.json').exists()
assert hashlib.sha256((cache/'node-LICENSE').read_bytes()).hexdigest()=='4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18'
with zipfile.ZipFile(cache/'payload.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
    def tree(folder,prefix,pattern='*'):
        for base,dirs,files in os.walk(folder):
            dirs[:]=[d for d in dirs if d not in ('.bin','.git','@ycore') and not os.path.islink(os.path.join(base,d))]
            for name in files:
                f=Path(base)/name
                if f.is_symlink() or not f.match(pattern):continue
                if name=='.env' or name.endswith(('.pfx','.log','.sqlite','.docx')):raise ValueError(f)
                z.write(f,prefix+'/'+f.relative_to(folder).as_posix())
    for name in ['YCore.dll','YCore.dll.manifest','YCore.vsto','Microsoft.Office.Tools.Common.v4.0.Utilities.dll',
                 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll']:
        z.write(dist/name,name)
    tree(dist/'ui','ui')
    tree(root/'skills','runtime/skills','SKILL.md')
    tree(modules,'runtime/node_modules')
    z.write(shutil.which('node'),'runtime/node.exe')
    z.write(cache/'node-LICENSE','runtime/node-LICENSE')
    z.write(root/'apps/agent-server/package.json','runtime/apps/agent-server/package.json')
    # Only files emitted by the current entry-point build are eligible.
    runtime=root/'apps/agent-server/dist'
    for name in (cache/'runtime-files.txt').read_text('utf-8-sig').splitlines():
        if Path(name).name!=name or not name.endswith('.js'):raise ValueError(name)
        z.write(runtime/name,'runtime/apps/agent-server/dist/'+name)
    z.write(root/'LICENSE','LICENSE')
    for name in ('LICENSE.txt','NOTICE.txt'):z.write(web/name,'WebView2-'+name)
    for package in ['react','react-dom','lucide-react','marked','scheduler']:
        for file in (root/'node_modules'/package).glob('LICENSE*'):z.write(file,'licenses/'+package+'/'+file.name)
    print(len(z.namelist()),'packaged files')

# Validate the archive before the installer compiler embeds it.
with zipfile.ZipFile(cache/'payload.zip') as z:
    if z.testzip() is not None:
        raise ValueError('Word archive integrity check failed')
    names=z.namelist()
    if len(set(n.lower() for n in names))!=len(names):
        raise ValueError('Duplicate Windows payload path')
    for n in names:
        if n.lower().endswith(('.docx','.sqlite','.pfx','.env','.log','.pem','.key')) or '.ycore-web' in n.lower():
            raise ValueError('Unexpected file in release payload: '+n)
    dll=z.read('YCore.dll')
    if any(t in dll for t in (b'LiveSelection',b'DocumentIdentity',b'CheckCopy','YCORE_TEST_NODE'.encode('utf-16-le'))):
        raise ValueError('Test instrumentation detected in production host')
    if 'runtime/apps/agent-server/dist/word-runtime.js' not in names:raise ValueError('Missing Word entry point')
    for src in [runtime/n for n in (cache/'runtime-files.txt').read_text('utf-8-sig').splitlines()]:
        if z.read('runtime/apps/agent-server/dist/'+src.name)!=src.read_bytes():
            raise ValueError('Stale runtime module: '+src.name)
    print('Verified Word payload integrity and production host')
