from pathlib import Path
import shutil,zipfile,json
root=Path(__file__).resolve().parent
workspace=root.parents[1]
runtime=workspace/'tools/desktop-transfer/node_modules/electron/dist'
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
dest=workspace/('exports/EBS_VOD_v'+version.replace('.','_'))
if dest.exists():raise SystemExit('Output already exists; select a new version.')
shutil.copytree(runtime,dest)
(dest/'electron.exe').rename(dest/'EBSVOD.exe')
app=dest/'resources/app';app.mkdir(parents=True,exist_ok=True)
for name in ['package.json','main.cjs','bridge.cjs','preload.cjs','api.cjs','catalog.json','queue.cjs','renderer.cjs','index.html','style.css','html-text.cjs','html-entities.json','media.cjs','state-updates.cjs']:
 shutil.copy2(root/name,app/name)
shutil.copytree(root/'opera-extension',dest/'opera-extension')
shutil.copy2(root/'README_KO.md',dest/'README_KO.md')
source=dest/'source';source.mkdir()
for f in root.iterdir():
 if f.is_file():shutil.copy2(f,source/f.name)
print('Portable:',dest,flush=True)
with zipfile.ZipFile(str(dest)+'.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5,strict_timestamps=False) as z:
 for f in dest.rglob('*'):
  if f.is_file():z.write(f,f.relative_to(dest.parent))
print('ZIP:',str(dest)+'.zip',flush=True)
