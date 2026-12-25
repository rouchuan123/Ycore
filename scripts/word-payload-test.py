"""Check an installer built locally and exercise its runtime outside the source tree."""
import hashlib
import io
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
installer = exe.read_bytes()
if hashlib.sha256(installer).hexdigest().upper() != checksum.read_text().split()[0].upper():
    raise ValueError('Checksum mismatch')

# The PE icon resources after payload.zip can exceed zipfile's 64 KiB search
# window. The packager writes an uncommented ZIP with a 22-byte end record.
end = installer.rfind(b'PK\x05\x06')
if end < 0 or installer[end + 20:end + 22] != b'\x00\x00':
    raise ValueError('Missing embedded payload end record')
payload = io.BytesIO(installer[:end + 22])
with tempfile.TemporaryDirectory(prefix='yc-runtime-') as temp, zipfile.ZipFile(payload) as archive:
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
