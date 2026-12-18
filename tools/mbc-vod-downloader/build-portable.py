from pathlib import Path
import shutil, zipfile, json, os

root = Path(__file__).resolve().parent
workspace = root.parents[1]
runtime = workspace / 'tools/desktop-transfer/node_modules/electron/dist'
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
output = Path(os.environ.get('MBC_OUTPUT_DIR') or workspace / 'exports')
output.mkdir(parents=True, exist_ok=True)
dest = output / ('MBC_Opera_VOD_v' + version.replace('.', '_'))
if dest.exists():
    raise SystemExit('Output exists; select a new version before rebuilding.')
ffmpeg = root / 'bin/ffmpeg.exe'
if not ffmpeg.exists():
    ffmpeg = workspace / 'tools/sbs-vod-downloader/bin/ffmpeg.exe'
if not ffmpeg.exists():
    raise SystemExit('Missing binary: ffmpeg.exe')
shutil.copytree(runtime, dest)
(dest / 'electron.exe').rename(dest / 'MBCVOD.exe')
app = dest / 'resources/app'
app.mkdir(parents=True, exist_ok=True)
for name in ['html-text.cjs', 'html-entities.json', 'state-updates.cjs', 'process-runner.cjs', 'package.json', 'main.cjs', 'preload.cjs', 'core.cjs', 'bridge.cjs', 'media-relay.cjs', 'catalog.cjs', 'queue.cjs', 'renderer.cjs', 'index.html', 'style.css']:
    shutil.copy2(root / name, app / name)
shutil.copy2(root / 'official.cjs', app / 'official.cjs')
(app / 'bin').mkdir()
shutil.copy2(ffmpeg, app / 'bin/ffmpeg.exe')
for name in ['FFmpeg-LICENSE.txt', 'versions.txt']:
    shutil.copy2(workspace / 'tools/sbs-vod-downloader/bin' / name, app / 'bin' / name)
shutil.copytree(root / 'opera-extension', app / 'opera-extension')
shutil.copytree(root / 'opera-extension', dest / 'opera-extension')
for name in ['README_KO.md', 'THIRD_PARTY.txt']:
    shutil.copy2(root / name, dest / name)
source = dest / 'source'
source.mkdir()
for file in root.iterdir():
    if file.is_file():
        shutil.copy2(file, source / file.name)
shutil.copytree(root / 'fixtures', source / 'fixtures')
print('Portable:', dest, flush=True)
shutil.copytree(root / 'opera-extension', source / 'opera-extension')
with zipfile.ZipFile(str(dest) + '.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=5, strict_timestamps=False) as z:
    for file in dest.rglob('*'):
        if file.is_file():
            z.write(file, file.relative_to(dest.parent))
print('ZIP:', str(dest) + '.zip', flush=True)
