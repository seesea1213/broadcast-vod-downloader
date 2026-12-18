# ODK와 EBS 개발 안내

2026-12-18에 [ODK 0.1.4](../tools/odk-vod-downloader/README_KO.md)와 [EBS 0.2.0](../tools/ebs-vod-downloader/README_KO.md)을 추가했습니다. 두 앱의 소스는 각 배포본을 만들 때 사용한 파일이며 SHA-256을 [소스 목록](../ODK_EBS_SNAPSHOT.json)에 기록했습니다. 실행 파일과 사용자 환경은 따로 준비합니다.

## 처음 복제한 뒤

저장소 최상위에서 실행하세요. Node.js 24를 사용하면 Windows와 Linux에서 기본 검사를 실행할 수 있습니다. 기본 검사에는 로그인이나 Electron 설치가 필요 없습니다.

```sh
node scripts/test.cjs odk ebs
```

Windows에서 화면을 열거나 배포본을 만들 때는 npm과 Python 3.10 이상도 준비합니다. EBS만 개발하면 `setup-runtime.py`를 생략할 수 있습니다.

```powershell
npm run setup:electron
python scripts/setup-runtime.py
npm run start:odk
npm run start:ebs
```

- **ODK**는 앱 왼쪽의 내장 브라우저에서 방송을 고릅니다. 방송별 폴더를 지정하고 회차를 체크합니다. Opera 확장을 설치할 필요가 없습니다.
- **EBS**는 `opera://extensions`에서 개발자 모드를 켜고 [opera-extension](../tools/ebs-vod-downloader/opera-extension) 폴더를 압축 해제된 확장으로 로드합니다. 앱에서 ‘Opera 연결’을 누르고 해당 방송의 재생 가능 여부를 확인합니다. 확장을 수정하면 확장과 이미 열려 있던 EBS 페이지를 새로고침합니다.

## 수정할 위치

| 작업 | ODK | EBS |
| --- | --- | --- |
| 프로그램·회차 탐색 | [api.cjs](../tools/odk-vod-downloader/api.cjs) | [api.cjs](../tools/ebs-vod-downloader/api.cjs)와 `catalog.json` |
| 제목과 저장 경로 | [official.cjs](../tools/odk-vod-downloader/official.cjs), `broadcasters.cjs`, `title-text.cjs`, `core.cjs` | [annual.cjs](../tools/ebs-vod-downloader/annual.cjs)의 `rootPath`, `plan` 및 `media.cjs`의 `safeTitle` |
| 네트워크와 이어받기 | `main.cjs`, `workspace.cjs`, [조각 관리 플러그인](../tools/odk-vod-downloader/plugins) | [bridge.cjs](../tools/ebs-vod-downloader/bridge.cjs), `opera-extension`, `media.cjs` |
| 화면과 동시 작업 | `renderer.cjs`, `queue.cjs`, `state-updates.cjs` | `renderer.cjs`, `queue.cjs`, `state-updates.cjs` |

### ODK 제목이 비거나 다르게 나올 때

1. `broadcast-catalog.json`의 방송사와 프로그램 식별자를 확인합니다. SBS·MBC·KBS·MBN의 동명 프로그램을 구분해야 합니다.
2. `official.cjs`에서 회차 번호와 날짜를 어떻게 대조하는지 봅니다. 공식 후보를 하나로 좁힐 수 없는 경우 ODK 정보가 사용됩니다. 부제까지 없으면 프로그램명으로 저장합니다.
3. 예를 들어 `739회 무소의 뿔처럼 자연인 윤흥기 (2026.12.14).mp4`의 회차·제목·날짜는 `official.test.cjs`에서 검증합니다. 제목의 HTML 문자 복원과 잘못된 매칭은 `title-text.test.cjs`, `broadcasters.test.cjs`도 확인합니다.
4. 배포된 캐시는 `official-titles.json`이며 PC별 캐시는 Electron 사용자 데이터 안의 `official-title-cache.json`입니다. 기본 실행에는 캐시 재생성이 필요 없습니다.

목록을 다시 수집하는 `build-catalog.py`와 제목을 생성하는 `build-title-cache.py`는 외부 사이트에 접속합니다. 후자는 SBS 입력으로 `exports/sbs-thetail-titles.json`을 읽습니다. 동봉된 테스트 입력과 배포 당시 입력의 SHA-256이 같으므로 다음과 같이 준비할 수 있습니다.

```powershell
New-Item -ItemType Directory -Force exports | Out-Null
Copy-Item tools/odk-vod-downloader/fixtures/sbs-tail-titles.json exports/sbs-thetail-titles.json
python tools/odk-vod-downloader/build-title-cache.py
```

### EBS 묶음이나 파일 경로가 달라질 때

- 0.3.1에서는 EBS 확장 0.2.0을 유지합니다. 세계테마기행의 주별 묶음과 다큐프라임의 중분류는 회차 선택에 사용합니다. 지식채널e를 포함해 `프로그램명/연도/YYYY-MM-DD 제목.mp4`로 저장합니다.
- `annual.cjs`가 경로와 중복 판정, 작업 복원을 처리합니다. `queue.cjs`는 두 편까지 처리하고 연도별 대기분만 보류합니다. `annual-v1.json`이 없으면 기존 `settings.json`에서 설정과 완료 경로를 읽습니다. 예전 파일을 옮기지 않습니다.
- `media.cjs`는 기본 8개, 최대 16개 구간을 동시에 받습니다. PowerShell에서 `$env:EBS_SPEED_TEST='1'` 설정 후 `node scripts/test.cjs ebs`를 실행하면 64 MiB 모의 전송을 포함합니다. 실제 방송사 속도는 별도 확인이 필요합니다.
- 화면 검사는 임시 프로필로 실행합니다. `tools/desktop-transfer/node_modules/electron/dist/electron.exe --user-data-dir="$env:TEMP\ebs-smoke-$([guid]::NewGuid())" tools/ebs-vod-downloader/ui-smoke.cjs`로 실제 앱과 모의 방송 데이터를 연결합니다. 폴더를 지정해 빌드할 때는 `build-portable.py --output-dir D:\BroadcastTools --no-zip`을 사용합니다.
- 공개 목록과 영상 전송은 PC에서 처리하고 재생 정보는 Opera를 통해 확인합니다. `bridge.test.cjs`는 확장 연결, 동시 요청, 미리보기 거부 및 탭 재사용을 모의 환경에서 검사합니다.
- MP4 구간 전송은 한 부분 파일과 상태 파일을 사용합니다. 서버가 구간 전송을 지원하는지, 파일 식별값이 같은지 확인한 다음 이어받기 여부를 판단합니다.

[EBS 연도별 업로더 연결과 시험](EBS_HANDOFF_KO.md)도 참고하세요.

## 포터블 빌드와 검증

```powershell
python tools/odk-vod-downloader/build-portable.py
python tools/ebs-vod-downloader/build-portable.py
node tools/odk-vod-downloader/fragment-smoke.cjs
```

두 빌드 모두 `exports` 아래에 버전별 폴더와 ZIP을 생성합니다. 같은 버전의 출력 폴더가 있으면 빌드가 멈춥니다. 기존 폴더를 먼저 다른 위치에 보관하세요. ODK의 `build-update.py`는 별도 검증 보고서가 필요한 기존 설치용 패치 도구입니다. 새 PC에서는 위 포터블 빌드를 사용하세요.

- 초기 공개 버전은 Windows와 Node.js 24.22.3에서 ODK 31개, EBS 9개, 기존 SBS·MBC 78개의 자동 검사를 통과했습니다. 저장소 전체 검사는 `node scripts/test.cjs`입니다.
- ODK의 [로컬 합성 영상 시험](validation/odk-parallel-resume.json)은 동시 요청 수, 조각 누락 시 중단, 이어받기와 프레임 해시를 검사합니다. 실패를 재현하기 위해 13번 조각에서 HTTP 404를 한 번 발생시킵니다.
- 두 앱의 포터블 ZIP과 코드, ODK 플러그인 및 EBS 확장 포함 여부를 확인했습니다. 실제 방송사 로그인과 장시간 다운로드는 이번 검증 범위에 포함되지 않습니다.
