"""Verify the release payload with authored data before copying the installer."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import time

root = Path(__file__).resolve().parents[1]
release = root / 'target/x86_64-pc-windows-msvc/release'
source = root / 'src-tauri/binaries'
artifacts = root / 'artifacts'

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

binary = release / 'lookwechat-collector.exe'
reader_chunks = list((root / 'dist/assets').glob('PdfPages-*.js'))
assert len(reader_chunks) == 1, 'Reader build is ambiguous'
assert reader_chunks[0].name.encode() in (release / 'lookwechat-desktop.exe').read_bytes(), 'Desktop reader assets are stale'
assert digest(binary) == digest(source / 'lookwechat-collector-x86_64-pc-windows-msvc.exe'), 'Collector mismatch'
files = [p for p in (source / '_internal').rglob('*') if p.is_file()]
assert files, 'Runtime dependencies missing'
installer_script = (release / 'nsis/x64/installer.nsi').read_text(encoding='utf-8').replace('\\', '/').casefold()
for file in files:
    relative = file.relative_to(source)
    assert digest(release / relative) == digest(file), 'Runtime dependency mismatch'
    # Verify NSIS actually includes this input, not just that a release copy exists.
    assert file.as_posix().casefold() in installer_script, 'NSIS dependency missing'

request = dict(protocol_version=1, id='authored-release-check', method='import_file', path=str(root / 'fixtures/demo.json'))
start = time.perf_counter()
completed = subprocess.run([str(binary)], input=json.dumps(request).encode() + b'\n', capture_output=True,
                           cwd=artifacts, timeout=45, creationflags=0x08000000, check=True)
response = json.loads(completed.stdout)
assert response['ok'] and response['id'] == request['id']
assert len(response['result'][0]['records']) == 6 and response['result'][0]['source'] == 'demo'
assert not completed.stderr, 'Unexpected collector diagnostics'
elapsed = round(time.perf_counter() - start, 2)
installer = release / 'bundle/nsis/LookWechat_0.1.0_x64-setup.exe'
assert installer.is_file(), 'Installer missing'
destination = artifacts / 'LookWechat_0.1.0_reader_x64-setup.exe'
shutil.copy2(installer, destination)
report = dict(installer=destination.name, bytes=destination.stat().st_size, sha256=digest(destination),
              collector_sha256=digest(binary), runtime_files_verified=len(files), authored_records=6,
              release_collector_seconds=elapsed, reader_chunk=reader_chunks[0].name, installed_by_this_task=False)
(artifacts / 'reader-delivery-20260914.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps(report))
