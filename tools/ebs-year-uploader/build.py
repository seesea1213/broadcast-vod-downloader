"""Local build only. Copy the unmodified client library from the verified local release.
No account data, GUI, queue state, videos or user settings are included.
"""
import os
import hashlib
import json
import importlib.util
import marshal
from pathlib import Path
import shutil
import struct
import sys
import zipfile
import zlib

ROOT=Path(__file__).resolve().parent
OUT=ROOT/'out'
OUT.mkdir(exist_ok=True)
VERSION=json.loads((ROOT/'package.json').read_text(encoding='utf-8'))['version'].replace('.', '_')
APP=Path(os.environ.get('EBS_UPLOAD_OUTPUT') or OUT)/('EBS_Year_Uploader_v'+VERSION)
DIST=ROOT.parent/'desktop-transfer/node_modules/electron/dist'
RELEASE='20797fe6a015258cdf87e99bc00dd2e673efe6d87c31d38603e896256f9dfd02'
ENGINE=Path('D:/H-DISK Folder Uploader')/('H-DISK-Folder-Uploader-'+RELEASE[:12]+'.exe')


def client():
    raw=ENGINE.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=RELEASE or sys.version_info[:2]!=(3,12):
        raise RuntimeError('Expected local build 20797fe6a015 and CPython 3.12')
    cookie=struct.Struct('!8sIIII64s')
    magic,total,start,size,ver,_=cookie.unpack_from(raw,len(raw)-cookie.size)
    if magic!=b'MEI\x0c\x0b\x0a\x0b\x0e' or ver!=312:
        raise RuntimeError('Unrecognized library format')
    base=len(raw)-total
    i=base+start
    while i<base+start+size:
        step,offset,n,_,packed,_=struct.unpack_from('!IIIIBc',raw,i)
        if raw[i+18:i+step].rstrip(b'\0')==b'PYZ.pyz':
            pyz=raw[base+offset:base+offset+n]
            data=zlib.decompress(pyz) if packed else pyz
            index=dict(marshal.loads(data[struct.unpack_from('!I',data,8)[0]:]))
            break
        i+=step
    else:
        raise RuntimeError('Client library missing')
    with zipfile.ZipFile(OUT/'client.zip','w',zipfile.ZIP_DEFLATED) as z:
        for package in ['integrations','integrations/hdisk_uploader']:
            z.writestr(package+'/__init__.py',b'')
        names=['hdisk_targets']+['integrations.hdisk_uploader.'+m for m in
          ('folder_source','hdisk_api_uploader','verified_copy','shared_queue','archive_transport','local_archive')]
        for name in names:
            _,offset,size=index[name]
            payload=zlib.decompress(data[offset:offset+size])
            z.writestr(name.replace('.','/')+'.pyc',importlib.util.MAGIC_NUMBER+bytes(12)+payload)


def python_dist(folder):
    root=Path(sys.base_prefix)
    folder.mkdir(exist_ok=True)
    for name in ['python.exe','python3.dll','python312.dll','vcruntime140.dll','vcruntime140_1.dll','LICENSE.txt']:
        shutil.copy2(root/name,folder/name)
    for name in ['DLLs','Lib','Lib/site-packages/PIL']:
        shutil.copytree(root/name,folder/name,ignore=shutil.ignore_patterns('__pycache__','site-packages','test','tests','idlelib','ensurepip','tkinter','tcl','*.pyc'),dirs_exist_ok=True)
    for item in (root/'Lib/site-packages').glob('pillow*.dist-info'):
        shutil.copytree(item,folder/'Lib/site-packages'/item.name,dirs_exist_ok=True)
    (folder/'python312._pth').write_text('DLLs\nLib\nLib/site-packages\n.\n',encoding='ascii')


def build():
    if not APP.exists():
        shutil.copytree(DIST,APP)
        (APP/'electron.exe').rename(APP/'EBSUploader.exe')
    dest=APP/'resources/app'
    dest.mkdir(parents=True,exist_ok=True)
    for name in ['index.html','style.css','ui.js','package.json','worker.py','file7.py','hdisk.py','library.py','preload.cjs','main.cjs']:
        shutil.copy2(ROOT/name,dest/name)
    shutil.copy2(ROOT.parent/'ebs-vod-downloader'/'catalog.json',dest/'catalog.json')
    shutil.copy2(OUT/'client.zip',dest/'client.zip')
    if not (dest/'python/python312._pth').is_file():
        python_dist(dest/'python')
    shutil.copy2(ROOT/'README_KO.md',APP/'사용안내.md')


if __name__=='__main__':
    client()
    if '--client-only' not in sys.argv:
        build()
