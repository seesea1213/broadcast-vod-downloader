from pathlib import Path
import argparse,os,shutil,zipfile,json
root=Path(__file__).resolve().parent
workspace=root.parents[1]
runtime=workspace/'tools/desktop-transfer/node_modules/electron/dist'
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
parser=argparse.ArgumentParser()
parser.add_argument('--output-dir',type=Path,default=os.environ.get('EBS_OUTPUT_DIR') or workspace/'exports')
parser.add_argument('--no-zip',action='store_true',help='Build only the runnable folder')
args=parser.parse_args()
dest=args.output_dir/('EBS_VOD_v'+version.replace('.','_'))
if not args.no_zip and Path(str(dest)+'.zip').exists():raise SystemExit('ZIP already exists; select a new output directory.')
if dest.exists():raise SystemExit('Output already exists; select a new version.')
shutil.copytree(runtime,dest)
(dest/'electron.exe').rename(dest/'EBSVOD.exe')
app=dest/'resources/app';app.mkdir(parents=True,exist_ok=True)
for name in ['package.json','main.cjs','bridge.cjs','preload.cjs','api.cjs','annual.cjs','catalog.json','queue.cjs','renderer.cjs','index.html','style.css','html-text.cjs','html-entities.json','media.cjs','state-updates.cjs']:
 shutil.copy2(root/name,app/name)
shutil.copytree(root/'opera-extension',dest/'opera-extension')
shutil.copy2(root/'README_KO.md',dest/'README_KO.md')
source=dest/'source';source.mkdir()
for f in root.iterdir():
 if f.is_file():shutil.copy2(f,source/f.name)
print('Portable:',dest,flush=True)
if args.no_zip:raise SystemExit(0)
with zipfile.ZipFile(str(dest)+'.zip','x',zipfile.ZIP_DEFLATED,compresslevel=5,strict_timestamps=False) as z:
 for f in dest.rglob('*'):
  if f.is_file():z.write(f,f.relative_to(dest.parent))
print('ZIP:',str(dest)+'.zip',flush=True)
