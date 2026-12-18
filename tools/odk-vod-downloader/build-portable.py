from pathlib import Path
import shutil,zipfile,json
root=Path(__file__).resolve().parent
workspace=root.parents[1]
runtime=workspace/'tools/desktop-transfer/node_modules/electron/dist'
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
dest=workspace/('exports/ODK_VOD_v'+version.replace('.','_'))
if dest.exists():raise SystemExit('Output already exists; select a new version.')
shutil.copytree(runtime,dest)
(dest/'electron.exe').rename(dest/'ODKVOD.exe')
app=dest/'resources/app';app.mkdir(parents=True,exist_ok=True)
for name in ['package.json','main.cjs','preload.cjs','core.cjs','api.cjs','official.cjs','broadcasters.cjs','broadcast-catalog.json','official-titles.json','queue.cjs','renderer.cjs','index.html','style.css','html-text.cjs','html-entities.json','title-text.cjs','title-coordinator.cjs','process-runner.cjs','state-updates.cjs','temp-files.cjs','workspace.cjs']:
 shutil.copy2(root/name,app/name)
shutil.copytree(root/'plugins',app/'plugins',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
shutil.copytree(workspace/'tools/sbs-vod-downloader/bin',app/'bin')
for name in ['README_KO.md','THIRD_PARTY.txt']:shutil.copy2(root/name,dest/name)
source=dest/'source';source.mkdir()
for f in root.iterdir():
 if f.is_file():shutil.copy2(f,source/f.name)
shutil.copytree(root/'fixtures',source/'fixtures')
shutil.copytree(root/'plugins',source/'plugins',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
print('Portable:',dest,flush=True)
with zipfile.ZipFile(str(dest)+'.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5,strict_timestamps=False) as z:
 for f in dest.rglob('*'):
  if f.is_file():z.write(f,f.relative_to(dest.parent))
print('ZIP:',str(dest)+'.zip',flush=True)
