from pathlib import Path
import shutil, zipfile, json, os

root = Path(__file__).resolve().parent
workspace = root.parents[1]
runtime = workspace / 'tools/desktop-transfer/node_modules/electron/dist'
version = json.loads((root / 'package.json').read_text(encoding='utf-8'))['version']
output = Path(os.environ.get('SBS_OUTPUT_DIR') or workspace / 'exports')
output.mkdir(parents=True, exist_ok=True)
dest = output / ('SBS_FreeVOD_v' + version.replace('.', '_'))
if dest.exists():
    raise SystemExit('Output exists; select a new version before rebuilding.')
for name in ['yt-dlp.exe', 'ffmpeg.exe']:
    if not (root / 'bin' / name).exists():
        raise SystemExit('Missing binary: ' + name)
shutil.copytree(runtime, dest)
(dest / 'electron.exe').rename(dest / 'SBSFreeVOD.exe')
app = dest / 'resources/app'
app.mkdir(parents=True, exist_ok=True)
for name in ['annual.cjs', 'html-text.cjs', 'html-entities.json', 'state-updates.cjs', 'process-runner.cjs', 'temp-files.cjs', 'workspace.cjs', 'package.json', 'main.cjs', 'preload.cjs', 'core.cjs', 'bridge.cjs', 'queue.cjs', 'renderer.cjs', 'index.html', 'style.css']:
    shutil.copy2(root / name, app / name)
shutil.copytree(root / 'bin', app / 'bin')
shutil.copytree(root / 'plugins', app / 'plugins', ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
shutil.copytree(root / 'opera-extension', app / 'opera-extension')
shutil.copytree(root / 'opera-extension', dest / 'opera-extension')
for name in ['README_KO.md', 'THIRD_PARTY.txt']:
    shutil.copy2(root / name, dest / name)
source = dest / 'source'
source.mkdir()
for file in root.iterdir():
    if file.is_file():
        shutil.copy2(file, source / file.name)
print('Portable:', dest, flush=True)
shutil.copytree(root / 'opera-extension', source / 'opera-extension')
shutil.copytree(root / 'plugins', source / 'plugins', ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
with zipfile.ZipFile(str(dest) + '.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=5, strict_timestamps=False) as z:
    for file in dest.rglob('*'):
        if file.is_file():
            z.write(file, file.relative_to(dest.parent))
print('ZIP:', str(dest) + '.zip', flush=True)
