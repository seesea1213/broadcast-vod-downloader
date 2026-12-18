"""Package an overwrite update without redistributing the unchanged Electron/FFmpeg runtimes."""
from pathlib import Path
import json,zipfile
root=Path(__file__).resolve().parent
workspace=root.parents[1]
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
target=workspace/('exports/ODK_v'+version.replace('.','_')+'_Broadcaster_Titles_Update.zip')
runtime=['package.json','main.cjs','preload.cjs','core.cjs','api.cjs','official.cjs','broadcasters.cjs','broadcast-catalog.json','official-titles.json','queue.cjs','renderer.cjs','index.html','style.css','html-text.cjs','html-entities.json','title-text.cjs','title-coordinator.cjs','process-runner.cjs','state-updates.cjs','temp-files.cjs','workspace.cjs']
instructions='''ODK 본편 다운로더 v0.1.4 업데이트

1. 기존 ODK 프로그램을 완전히 종료하세요.
2. 이 ZIP 안의 resources 폴더 등을 ODKVOD.exe가 있는 기존 폴더에 덮어쓰세요.
3. ODKVOD.exe를 실행하고 화면에 v0.1.4가 표시되는지 확인하세요.

SBS·MBC·KBS·MBN의 공식 회차 제목과 방송일을 우선합니다.
확인되지 않는 경우 ODK의 제목과 공개일을 사용합니다.

기본 8개 조각 병렬·최대 두 방송 동시는 유지됩니다.
기존 설정·완료 기록과 다운로드한 완성 파일은 유지합니다.
이 ZIP은 업데이트용입니다. 기존 Electron 실행 파일 및 FFmpeg가 필요합니다.
새 조각 관리 플러그인은 동봉 yt-dlp 2026.12.12와 함께 설치해야 합니다.
구버전 앱이 계속 실행 중이면 새 코드는 적용되지 않습니다.

검증 범위: VALIDATION.json 및 README_KO.md 참고.
'''
reports={}
for name in ['odk-ui-stability-check.json','odk-broadcaster-check.json','odk-title-tests.json']:
 reports[name]=json.loads((workspace/'exports'/name).read_text(encoding='utf-8'))
if any('error' in report for report in reports.values()):raise SystemExit('Validation reports contain a failure; not packaging.')
assert reports['odk-title-tests.json']['failed']==0 and reports['odk-title-tests.json']['passed']>=24
with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for name in runtime:z.write(root/name,'resources/app/'+name)
 for file in (root/'plugins').rglob('*.py'):z.write(file,'resources/app/'+file.relative_to(root).as_posix())
 for name in ['yt-dlp.exe','yt-dlp-LICENSE.txt','yt-dlp-THIRD_PARTY_LICENSES.txt','versions.txt']:
  z.write(workspace/'tools/sbs-vod-downloader/bin'/name,'resources/app/bin/'+name)
 for name in ['README_KO.md','THIRD_PARTY.txt']:z.write(root/name,name)
 for file in root.rglob('*'):
  if file.is_file() and not any(part in ('__pycache__','node_modules','bin') for part in file.relative_to(root).parts):z.write(file,'source/'+file.relative_to(root).as_posix())
 z.writestr('UPDATE_KO.txt',instructions)
 z.writestr('VALIDATION.json',json.dumps(reports,ensure_ascii=False,indent=2))
print(target)
print('Bytes:',target.stat().st_size)
