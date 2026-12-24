"""Check an installer built locally and exercise its runtime outside the source tree."""
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
exe = Path(sys.argv[1]).resolve(strict=True)
version = re.fullmatch(r'YCore-Setup-(v\d+\.\d+\.\d+)\.exe', exe.name)
if not version:
    raise ValueError('Expected a versioned YCore installer')
checksum = exe.with_name('SHA256-' + version.group(1) + '.txt')
if hashlib.sha256(exe.read_bytes()).hexdigest().upper() != checksum.read_text().split()[0].upper():
    raise ValueError('Checksum mismatch')

with tempfile.TemporaryDirectory(prefix='yc-runtime-') as temp, zipfile.ZipFile(exe) as archive:
    retired = {'agent', 'index', 'app', 'word-client', 'workflows', 'edit-mode', 'session-title'}
    for name in archive.namelist():
        if name.startswith(('runtime/apps/web/', 'python/', 'runtime/node_modules/fastify/')):
            raise ValueError('Unexpected component ' + name)
        if name.startswith('runtime/apps/agent-server/dist/') and Path(name).stem in retired:
            raise ValueError('Unexpected runtime module ' + name)
        if name.startswith('runtime/'):
            archive.extract(name, temp)
    runtime = Path(temp) / 'runtime'
    (runtime / 'tmp').mkdir()
    print('Installer hash and runtime inventory OK', flush=True)
    subprocess.run([runtime / 'node.exe', 'apps/agent-server/dist/word-runtime.js', '--check-install'],
                   cwd=runtime, check=True, timeout=45)
    subprocess.run([runtime / 'node.exe', root / 'scripts/word-recovery-smoke.mjs'],
                   cwd=runtime, check=True, timeout=125)
