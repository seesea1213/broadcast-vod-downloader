# EBS 연도별 다운로더와 업로더 인수인계

2026-12-18 기준으로 [다운로더 0.3.1](../tools/ebs-vod-downloader/README_KO.md), [Opera 확장 0.2.0](../tools/ebs-vod-downloader/opera-extension), [업로더 0.1.0](../tools/ebs-year-uploader/README_KO.md)을 함께 사용합니다. 앱은 Windows에서 각각 독립 실행됩니다.

## 동료 Codex에 그대로 전달할 요청

> https://github.com/seesea1213/broadcast-vod-downloader 의 main에서 AGENTS.md와 docs/EBS_HANDOFF_KO.md, 두 EBS 앱의 README_KO.md를 읽어줘. 기존 작업이 있으면 보존하고 codex/로 시작하는 새 브랜치에서 EBS만 작업해줘. 먼저 node scripts/test.cjs ebs 와 python scripts/test-uploaders.py --station ebs 를 실행해 통과·실패·건너뜀을 구분해줘. 모의 프로필로 다운로더 완료 기록과 업로더 게시 장부의 양방향 호환성을 검증해줘. 운영 계정 로그인, 실제 영상 전송, 게시, 백업이나 원본 삭제는 하지 마. 변경 내용과 검사 결과를 한국어로 정리해줘.

## 새 PC에서 시작하기

저장소 루트에서 실행합니다. 이미 복제한 경우 현재 변경 내용을 먼저 확인하세요. 자동 검사는 Node.js 24 및 Python 3.12로 확인했습니다. 아래 기본 검사에는 npm 설치나 실제 계정이 필요 없습니다.

```powershell
git clone https://github.com/seesea1213/broadcast-vod-downloader.git
cd broadcast-vod-downloader
git switch -c codex/ebs-next
node scripts/test.cjs ebs
python scripts/test-uploaders.py --station ebs
```

Windows 개발 환경에서 화면을 실행하려면 Node.js, npm, 64비트 CPython 3.12가 필요합니다. Python은 Pillow가 설치된 실행 파일을 지정하세요. 포터블 빌드에는 기본 설치의 `Lib/site-packages/PIL`이 필요합니다.

```powershell
npm run setup:electron
python -m pip install Pillow
$env:BROADCAST_PYTHON = (python -c "import sys;print(sys.executable)")
npm run start:ebs
# 아래 명령은 별도 PowerShell에서 같은 Python 설정으로 실행합니다.
npm run start:ebs-upload
```

- 다운로더에서 **속도 · 연동**을 열고 Opera 개발자 모드에서 `tools/ebs-vod-downloader/opera-extension`을 로드합니다. 기존 EBS 확장 0.2.0은 재사용할 수 있습니다. Opera 연결 후 프로그램을 고르고 최근 또는 전체 회차를 조회하세요.
- 다운로드는 `D:\Downloads\EBS\프로그램명\연도\YYYY-MM-DD 제목.mp4`가 기본입니다. 기존 설정이 있으면 유지합니다. 프로그램 전용 폴더를 지정하면 그 바로 아래에 연도가 붙습니다. 기본 8구간, 최대 16구간, 전체 동시 전송은 두 편입니다. 구간 요청 미지원 시 한 연결을 씁니다. Opera는 재생 권한을 확인하고 파일은 PC 연결로 받습니다.
- 업로더는 25초마다 다운로드 기록을 읽습니다. 제목, 소개, 대표 이미지와 첨부 범위를 확인하세요. 제목은 `EBS 세계테마기행 2025년 모음` 형식으로 제안합니다. 기행은 공통 페이지의 `stepId`로, 다큐·지식채널e는 해당 프로그램의 공식 메타데이터로 자료를 찾습니다. 오래된 단편처럼 전용 소개가 없으면 공식 주소를 지정하거나 권한이 있는 이미지 한 장과 소개를 직접 넣으세요.

## 변경할 코드와 데이터

| 작업 | 파일과 규칙 |
|---|---|
| 회차 조회·본편 확인 | [api.cjs](../tools/ebs-vod-downloader/api.cjs), `catalog.json`, `bridge.cjs`, `opera-extension`. 미리보기와 다른 회차는 저장하지 않습니다. |
| 방송일·폴더·중복 | [annual.cjs](../tools/ebs-vod-downloader/annual.cjs)의 `sortRows`, `plan`, `remember`, `posted`. `main.cjs`가 설정과 작업을 저장합니다. |
| 전송·보류 | `media.cjs`가 4 MiB 구간과 파일 식별값으로 이어받기를 처리합니다. `queue.cjs`의 `holdYear`는 대기분만 보류합니다. |
| 업로더 목록·공식 정보 | [library.py](../tools/ebs-year-uploader/library.py)의 `catalogue`, `trip_card`, `program_details`, `load_meta`. 빌드 시 다운로더의 `catalog.json`을 복사합니다. |
| 편집·게시 | 업로더의 `ui.js`, `main.cjs`, `worker.py`, `hdisk.py`, `file7.py`. `상태 조회 → 영수증 확인 → 백업 접수` 순서를 유지합니다. |

`%APPDATA%\EBS 다큐·기행 다운로더\annual-v1.json`에서 `history`와 `jobs`를 영상 ID로 합치며 현재 작업을 우선합니다. `status=완료`, `completed[id]`와 `final` 일치, 방송 연도 폴더 및 날짜가 맞는 MP4만 첨부합니다. 작업 목록을 비워도 0.3.1이 보존한 완료 기록은 남습니다. 0.3.0에서 이미 비워 세부 기록을 잃은 회차는 파일명만으로 자동 복구하지 않습니다.

초안은 `%APPDATA%\EBS 연도별 업로더\drafts.json`에, 이미지와 등록 기록은 `%LOCALAPPDATA%\EBS Year Uploader`에 둡니다. `registrations\<키>\record.json`에 `state=done`, `postId`, `archiveId`가 있으면 다운로더가 `episodeIds`를 읽어 백업 후 삭제된 회차를 다시 받지 않습니다. 다른 PC의 게시 장부는 자동으로 합쳐지지 않습니다. 운영 장부와 계정 설정은 Git에 추가하지 마세요.

## 빌드와 외부 구성 요소

```powershell
python tools/ebs-vod-downloader/build-portable.py --output-dir D:\BroadcastTools --no-zip
$env:EBS_UPLOAD_OUTPUT = 'D:\BroadcastTools'
python tools/ebs-year-uploader/build.py
```

다운로더는 같은 버전의 기존 출력 폴더에 덮어쓰지 않습니다. 업로더의 게시 기능과 포터블 빌드에는 별도로 설치한 **H-DISK-Folder-Uploader-20797fe6a015.exe**가 필요합니다. `D:\H-DISK Folder Uploader`에서 원본 해시와 Python 버전을 확인하고 로컬 `out/client.zip`을 만듭니다. 빌드된 업로더에는 해당 라이브러리가 들어가므로 공개 저장소에 올리지 마세요. 저장소만으로 목록과 초안, 오프라인 검사를 개발할 수 있습니다.

실제 운영에는 해당 Windows 사용자의 `D:\H-DISK Folder Uploader\accounts\<사용자>\uploader.ini`와 File7 백업 작업자, 직접 DB 백업 설정이 필요합니다. 기존 공용 업로더와 계정 설정 및 백업 인프라만 공유합니다. 별도 설치 자료는 권한이 있는 경로에서 준비하세요.

**게시 및 원본 삭제 조건** — 한 방송·연도는 한 번만 등록합니다. 대기·보류·실패·누락이 있으면 게시가 차단됩니다. 작업에 넣지 않았던 방송분은 집계되지 않으므로 연도 전체인지 직접 확인하세요. 배포 권한이 있는 자료만 전송하세요. 게시 결과가 불분명하면 **결과 조회**, 게시 후 백업 접수 실패는 **백업 재시도**를 사용합니다. File7이 각 파일의 백업 저장을 승인하면 그 원본을 휴지통 없이 영구 삭제합니다. 별도의 영상 전체 재해시나 백업 총량 대조를 추가하지 않습니다.

## 재현 가능한 검사

```powershell
# 선택 사항. 64 MiB 합성 데이터로 병렬 상한 검사
$env:EBS_SPEED_TEST = '1'
node scripts/test.cjs ebs
# 지원하는 클라이언트가 설치된 PC에서만 실행
python tools/ebs-year-uploader/build.py --client-only
python scripts/test-uploaders.py --station ebs --require-client
# Electron 설치 후 모의 화면 검사
$electron = '.\tools\desktop-transfer\node_modules\electron\dist\electron.exe'
& $electron --user-data-dir="$env:TEMP\ebs-smoke-$([guid]::NewGuid())" tools/ebs-vod-downloader/ui-smoke.cjs
& $electron tools/ebs-year-uploader/smoke.cjs
```

Windows에서 EBS 다운로더 20개, 업로더 15개 및 두 앱 화면을 검사했습니다. 기본 환경에서는 속도 검사 1개와 외부 클라이언트 검사 5개가 생략됩니다. 화면 검사는 모의 기록을 쓰고 업로더는 임시 폴더에서 초안·날짜순 첨부·보류 상태를 확인합니다. 게시와 백업 승인은 가짜 응답과 임시 파일로 시험했습니다. 실제 H-DISK 게시, 운영 File7 백업·삭제, EBS 본편 실전 전송 속도는 확인하지 않았습니다.
