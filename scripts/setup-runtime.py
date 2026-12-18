"""Install the exact published Windows binaries without requiring Git LFS."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import urllib.request
import zipfile
import argparse

root = Path(__file__).resolve().parents[1]
if os.name != 'nt':
    raise SystemExit('These runtime tools are Windows .exe files. Unit tests can run separately with Node.')
manifest = json.loads((root / 'RUNTIME_VERSIONS.json').read_text(encoding='utf-8'))
asset = manifest['runtimeAsset']
parser = argparse.ArgumentParser()
parser.add_argument('--archive', type=Path, help='Use a previously downloaded, checksum-matching runtime ZIP')
args = parser.parse_args()
def digest(file):
    value = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            value.update(chunk)
    return value.hexdigest()
cache = root / 'exports'
cache.mkdir(exist_ok=True)
archive = args.archive.resolve() if args.archive else cache / 'runtime-tools.zip'
if not archive.is_file() or digest(archive) != asset['sha256']:
    if args.archive:
        raise SystemExit('The supplied runtime ZIP is missing or its SHA-256 does not match.')
    temporary = archive.with_suffix('.download')
    request = urllib.request.Request(asset['url'], headers={'User-Agent': 'BroadcastVOD-runtime-setup'})
    with urllib.request.urlopen(request, timeout=120) as response, temporary.open('wb') as target:
        shutil.copyfileobj(response, target, length=1024 * 1024)
    if digest(temporary) != asset['sha256']:
        raise SystemExit('Runtime ZIP SHA-256 mismatch; binaries were not installed.')
    temporary.replace(archive)
destination = root / 'tools' / 'sbs-vod-downloader' / 'bin'
destination.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(archive) as source:
    for name, expected in manifest['files'].items():
        if Path(name).name != name or '/' in name or '\\' in name:
            raise SystemExit('Invalid runtime member name')
        output = destination / name
        temporary = output.with_suffix(output.suffix + '.installing')
        with source.open(name) as incoming, temporary.open('wb') as target:
            shutil.copyfileobj(incoming, target, length=1024 * 1024)
        if digest(temporary) != expected['sha256']:
            raise SystemExit('Runtime member checksum mismatch: ' + name)
        temporary.replace(output)
print('Installed exact runtime files in', destination)
# The MBC developer launch looks for FFmpeg inside its own app folder.
mbc = root / 'tools' / 'mbc-vod-downloader' / 'bin'
mbc.mkdir(parents=True, exist_ok=True)
if not (mbc / 'ffmpeg.exe').is_file() or digest(mbc / 'ffmpeg.exe') != manifest['files']['ffmpeg.exe']['sha256']:
    temporary = mbc / 'ffmpeg.exe.installing'
    shutil.copyfile(destination / 'ffmpeg.exe', temporary)
    temporary.replace(mbc / 'ffmpeg.exe')
print('Installed MBC development FFmpeg in', mbc)

# ODK development mode resolves runtime tools beside its own main.cjs.
odk = root / 'tools' / 'odk-vod-downloader' / 'bin'
odk.mkdir(parents=True, exist_ok=True)
for name, expected in manifest['files'].items():
    output = odk / name
    if not output.is_file() or digest(output) != expected['sha256']:
        temporary = output.with_suffix(output.suffix + '.installing')
        shutil.copyfile(destination / name, temporary)
        temporary.replace(output)
print('Installed ODK development tools in', odk)
