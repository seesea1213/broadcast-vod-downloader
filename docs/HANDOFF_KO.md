# 동료 Codex를 위한 개발 인수인계

2026-12-18 기준입니다. [앱·확장 버전과 사용법](../README.md) 및 [변경 규칙](../AGENTS.md)을 함께 확인하세요.

EBS 다운로더 0.3.1과 EBS 업로더 0.1.0은 **[EBS 전용 개발 안내](EBS_HANDOFF_KO.md)**에서 시작하세요. ODK 0.1.4는 [ODK·EBS 개발 안내](ODK_EBS_KO.md)를 참고하세요. 연도별 게시·백업 절차는 SBS·MBC·EBS에 적용됩니다.

## 1. 동료에게 보낼 첫 요청

> https://github.com/seesea1213/broadcast-vod-downloader 를 작업 폴더에 복제하고 AGENTS.md, docs/HANDOFF_KO.md, 담당 앱의 README_KO.md를 읽어줘. 기존 작업이 있으면 보존하고 새 codex/ 브랜치에서 시작해줘. node scripts/test.cjs와 python scripts/test-uploaders.py를 먼저 실행하고 실패와 건너뛴 항목을 구분해줘. 실제 계정 사용, 영상 다운로드, 게시, 백업, 원본 삭제 없이 내가 지정한 기능만 수정하고 회귀 검사를 추가해줘. 변경 파일과 검사 결과, 추가로 필요한 외부 구성 요소를 한국어로 설명해줘.

공개 저장소이므로 읽기와 복제는 바로 가능합니다. 동료가 원본에 직접 푸시하려면 쓰기 권한이 필요합니다. 권한이 없으면 본인 계정으로 포크하고 아래 주소를 포크 주소로 바꿔 작업한 뒤 원본 `main`에 PR을 보내세요.

~~~sh
git clone https://github.com/seesea1213/broadcast-vod-downloader.git
cd broadcast-vod-downloader
git switch -c codex/year-queue-fix
node scripts/test.cjs
python scripts/test-uploaders.py
~~~

브랜치 이름은 작업에 맞게 정하세요. 한 방송사만 검사하려면 `node scripts/test.cjs sbs` 또는 `node scripts/test.cjs mbc`를 실행합니다. 업로더 검사기는 앱별 임시 프로필과 독립 Python 프로세스를 사용합니다. 가까운 경로에 이름이 같은 모듈이 있어도 두 앱의 모듈이 섞이지 않습니다.

## 2. 어디를 고칠까

| 작업 | 먼저 볼 파일 | 주의할 동작 |
|---|---|---|
| 연도 보류·재개와 동시 작업 | 각 `tools/*-vod-downloader/queue.cjs`, `queue.test.cjs`, `renderer.cjs` | 대기분만 보류. 전송 중인 회차와 직접 중단한 회차 구분 |
| SBS 회차와 제공 중단 | `tools/sbs-vod-downloader/core.cjs`, `main.cjs`, `annual.cjs` | `service_yn === 'N'`만 제공 중단으로 분류. 다음 회차 진행과 개별 재시도 유지 |
| SBS 속도와 이어받기 | `process-runner.cjs`, `workspace.cjs`, `plugins/sbs/yt_dlp_plugins/postprocessor/sbs_fragments.py` | 병렬 상한, 순서대로 병합, 중단 후 체크포인트 유지 |
| MBC 화질·다운로드 | `tools/mbc-vod-downloader/official.cjs`, `bridge.cjs`, `opera-extension/official.js`와 `background.js` | 공식 창 선택, 전송 번호와 완료 파일 연결, 오류 구분 |
| 업로더 화면과 초안 | 각 `tools/*-year-uploader/`의 `ui.js`, `preload.cjs`, `main.cjs` | Electron에서 IPC로 요청하고 Python `worker.py`가 처리 |
| 묶음과 메타데이터 | `library.py`, `test_local.py` | 프로그램·연도별 완료분, 대표 이미지와 소개, 첨부 순서와 누락 확인 |
| 게시와 백업 | `hdisk.py`, `file7.py` | 게시 결과가 불확실하면 먼저 결과 조회. 백업 접수 실패 시 백업만 재시도 |

## 3. Windows 다운로더 준비

아래 명령은 저장소 루트의 PowerShell에서 실행합니다. 개발 시 확인한 버전은 Node.js 24.22.3, Python 3.12.14, Electron 45.4.1입니다. `tools/desktop-transfer`는 공통 Electron 설치 위치입니다.

~~~powershell
npm run setup:electron
python scripts/setup-runtime.py
npm run start:sbs
# MBC는 별도 터미널에서 실행
npm run start:mbc
~~~

설치 스크립트가 [고정 도구](../RUNTIME_VERSIONS.json)의 ZIP과 각 파일의 SHA-256을 확인합니다. ZIP을 이미 받은 경우 `python scripts/setup-runtime.py --archive D:\Temp\runtime-tools.zip`처럼 경로를 지정합니다. yt-dlp 2026.12.12와 FFmpeg를 SBS의 `bin`에 설치하고 MBC 개발 폴더에도 FFmpeg를 배치합니다.

1. Opera의 `opera://extensions`에서 개발자 모드를 열고 해당 앱의 `opera-extension` 폴더를 압축 해제된 확장으로 로드합니다. 같은 Opera에서 두 확장을 함께 쓸 수 있습니다. 이전 버전이 중복 실행되지 않게 확인하세요.
2. 앱의 **Opera 연결**을 누릅니다. MBC에서 화질을 지정하려면 확장 0.2.1을 사용하세요. 0.2.0은 기본 모드만 지원합니다. 로그인은 사용자가 Opera에서 합니다.
3. 대용량 작업 전 기본 폴더와 방송 전용 폴더, Opera의 임시 저장 위치를 확인하세요. [경로 설명](SETTINGS_KO.md)을 참고하세요.

포터블은 다음 명령으로 각각 빌드합니다. 기본 출력은 `exports/`이며 `SBS_OUTPUT_DIR` 또는 `MBC_OUTPUT_DIR`로 바꿀 수 있습니다. 실행 파일과 리소스를 함께 배포하세요.

~~~powershell
python tools/sbs-vod-downloader/build-portable.py
python tools/mbc-vod-downloader/build-portable.py
~~~

## 4. Windows 업로더 준비

기본 검사에는 이 절의 준비가 필요 없습니다. 실제 연동에는 사용 권한이 있는 H-DISK Folder Uploader 릴리스 `20797fe6a015`와 별도 File7 작업자가 필요합니다. 세 업로더는 독립 실행되며 공용 업로더의 계정 설정과 백업 인프라를 이용합니다.

- `build.py`가 `D:\H-DISK Folder Uploader\H-DISK-Folder-Uploader-20797fe6a015.exe`의 전체 SHA-256과 CPython 3.12를 확인한 뒤 각 앱의 `out/client.zip`을 만듭니다. 파일이 없거나 버전이 다르면 담당자에게 일치하는 배포본을 요청하세요. 체크섬 검사를 유지합니다.
- Windows용 CPython 3.12 전체 설치본과 Pillow가 필요합니다. 포터블 빌드는 `sys.base_prefix\Lib\site-packages\PIL`을 복사하므로 해당 기본 설치본에 Pillow가 있어야 합니다. `BROADCAST_PYTHON`은 개발 모드에서 사용할 Python 실행 파일의 절대 경로입니다.

~~~powershell
npm run setup:electron
python -m pip install Pillow==13.0.0
$env:BROADCAST_PYTHON = python -c "import sys; print(sys.executable)"
python tools/mbc-year-uploader/build.py --client-only
python tools/sbs-year-uploader/build.py --client-only
python scripts/test-uploaders.py --require-client
~~~

아래 명령은 앱별로 골라 실행하세요. 앱을 열면 현재 Windows 사용자의 실제 기록을 읽을 수 있습니다. **전송 및 게시**를 누르면 게시 후 백업이 이어지고 파일마다 저장 승인을 받은 원본이 영구 삭제됩니다. 개발용 검사는 위 명령으로 끝내세요.

~~~powershell
npm run start:mbc-upload
npm run start:sbs-upload
python tools/mbc-year-uploader/build.py
python tools/sbs-year-uploader/build.py
~~~

결과물은 각 앱의 `out/MBC_Year_Uploader_v0_1_1/MBCUploader.exe`와 `out/SBS_Year_Uploader_v0_1_1/SBSUploader.exe`입니다. 폴더 전체가 필요합니다. 런타임, 계정, 게시 기록은 Git에 올리지 않습니다.

## 5. 수정 후 전달

변경한 동작의 회귀 검사를 추가하고 1절 검사를 다시 실행하세요. `git diff --check`와 `git diff --cached`로 범위를 확인하고 관련 소스만 커밋합니다. `git push -u origin HEAD`로 작업 브랜치를 올린 뒤 PR에 변경 동작, 검사 결과, [미검증 항목](KNOWN_ISSUES_KO.md)과 확장 새로고침 필요 여부를 적으세요.
