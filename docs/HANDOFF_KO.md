# SBS·MBC 개발 인수인계

## 현재 소스의 위치

이 저장소는 기존 작업 폴더의 `tools/sbs-vod-downloader`와 `tools/mbc-vod-downloader`에서 텍스트 소스를 그대로 가져왔습니다. 원본과 비교할 SHA-256은 `SOURCE_SNAPSHOT.json`에 있습니다. 운영 중인 서버나 브라우저 세션을 원격 복제한 것은 아닙니다.

앱 코드·확장·검사·fixture·기존 한국어 README·기존 빌드 스크립트·yt-dlp 플러그인을 모두 포함합니다. 실행 파일은 정확히 같은 바이트를 릴리스 자산으로 분리했습니다. Python 캐시와 생성 영상·진행 중 조각은 소스가 아니므로 Git에 넣지 않습니다.

## 공통 구조

| 파일 | 역할 |
| --- | --- |
| `main.cjs` | Electron 창, IPC, 설정, 작업 큐, 실행 파일 선택, 실제 다운로드·파일 확정 |
| `preload.cjs` | 격리된 renderer에 제한된 IPC API 노출 |
| `renderer.cjs`, `index.html`, `style.css` | 회차 선택, 검색, 방송별 폴더·중단, 작업 행 재사용 |
| `core.cjs` | 방송사별 프로그램·회차·화질 조회와 파일명, CLI 인수 |
| `bridge.cjs` | 127.0.0.1 동적 포트의 확장 연결, 임시 키, 요청 큐·취소·타임아웃 |
| `queue.cjs` | 프로그램별 순차 처리와 서로 다른 프로그램 병렬 실행 |
| `process-runner.cjs` | 자식 프로세스 출력 소비, UTF-8 경계, 로그 버퍼 상한, 중단 |
| `state-updates.cjs` | 스냅샷 생성·전송을 초당 최대 2회로 합치기 |
| `html-text.cjs`, `html-entities.json` | HTML 숫자·16진수·이름 코드와 중첩 코드를 실제 Unicode로 복원 |

각 앱의 설정·연결 포트·확장은 분리되어 있습니다. 자동 완료 파일 개명이나 기존 완료 기록 삭제는 하지 않습니다. 앱을 재실행하면 작업 큐는 새로 시작하고 폴더·완료 기록을 읽습니다.

## SBS 0.3.3 / 확장 0.2.2

### 목록과 주소

1. Opera에서 SBS 프로그램 탭을 선택합니다.
2. 앱의 목록 버튼이 `bridge.requestPage()`를 호출합니다.
3. 확장이 `chrome.tabs.query({active:true,lastFocusedWindow:true})`로 그 시점의 활성 SBS 탭을 읽습니다.
4. `core.discover()`가 프로그램 메뉴를, `listAll()`이 공개 회차 API를 페이지 끝까지 조회합니다.
5. 조회가 완료되어야 앱의 프로그램·회차 목록을 교체합니다. 브라우저 heartbeat만으로 목록이나 앱 주소를 바꾸지 않습니다.

SBS API 요청은 해당 Opera 페이지의 MAIN world에서 `credentials:'omit'`으로 실행합니다. 공개 API의 `Access-Control-Allow-Origin: *` 응답에는 credentials 허용이 없어 쿠키 포함 요청이 실패했던 이력이 있습니다. 영상 데이터는 일반 PC 회선에서 받습니다.

### 화질과 파일

`freshVideo()`는 API가 허용하는 무료 전체 영상을 1080p 요청 → 720p → 480p 순서로 확인합니다. 미리보기·로그인 필요·지역 제한 응답을 그대로 저장하지 않습니다. 파일명은 회차 제목 + 실제 방송일이며 HTML 문자 코드 복원을 적용합니다.

### 병렬 조각 관리

현재는 `m3u8:native -N 8`을 사용합니다. 단순히 native 병렬로 되돌린 것만은 아닙니다.

- `plugins/sbs/yt_dlp_plugins/postprocessor/sbs_fragments.py`의 `SBSBoundedFragmentsPP`를 `before_dl`에 로드합니다.
- 이 모듈은 동봉 **yt-dlp 2026.12.12**의 `yt_dlp.downloader.fragment`에 한정해 executor 참조를 바꿉니다. Python 전체의 `concurrent.futures` 모듈을 전역 교체하지 않습니다.
- ordered executor의 미소비 Future 수를 작업 수 이하·최대 8개로 제한합니다. 앞쪽 조각이 느릴 때 모든 뒤 조각을 먼저 예약하는 문제를 방지합니다.
- 다운로드용 context 복사본에서 이전 `fragment_filename_sanitized`를 제거합니다. 실패한 새 요청이 과거 조각 파일명을 결과로 물려받지 않게 합니다.
- 체크포인트 번호는 병렬 진행 콜백의 공유 카운터 대신 실제 병합한 `-FragN` 파일명에서 얻습니다.
- `sbs_committed_bytes`와 조각 번호를 임시 JSON에 기록한 뒤 교체합니다. 출력 스트림이 이미 닫혔거나 기록 바이트 수가 맞지 않으면 마지막 정상 체크포인트를 보존합니다.
- 재시작 시 체크포인트 이후에만 붙은 미확정 파일 꼬리를 되돌린 뒤 native 이어받기로 넘깁니다.

회차별 작업 위치는 `저장 폴더/.sbs-work/회차ID`입니다. `workspace.cjs`가 이를 관리하고 최종 파일은 선택한 저장 폴더에 둡니다. 유효한 기존 native 부분 파일·ytdl 쌍은 가져옵니다. v0.3.2의 FFmpeg 미완성 파일은 native 체크포인트가 없어 가져오지 않습니다.

`ensureMP4()`는 헤더의 `ftyp`를 확인하고, native 수신 후 remux 직전에 멈춘 파일이면 FFmpeg로 컨테이너를 복구합니다. 이것이 영상 전체 무결성 검사와 같은 것은 아닙니다.

### 변경 이력에서 중요한 점

v0.3.2는 조각 파일과 UI 메모리 부담을 같이 줄이려고 FFmpeg 연속 저장으로 변경했습니다. 사용자가 실서버에서 심한 속도 저하를 보고하여 **v0.3.3에서 8개 병렬을 복원**했습니다. UI 갱신 제한·행 재사용·로그 버퍼 상한·문자 코드 복원은 유지합니다. 같은 문제를 해결하려고 다시 단일 스트림으로 바꾸지 마세요.

## MBC 0.1.6 / 확장 0.1.5

### 목록·재생 주소

공개 프로그램 설명·회차 목록은 `catalog.cjs`가 일반 회선으로 먼저 조회하고 실패하면 Opera로 전환합니다. 목록 감지는 SBS와 달리 기존 자동 동작이 남아 있습니다.

재생용 HTML을 별도 `fetch`로 다시 읽을 때 실패했던 이력이 있어, 확장이 정상 페이지 탐색 후 DOM에서 프로그램·회차 ID와 itemId를 읽습니다. 주소에서 `?bid=`가 사라져도 inline `broadcastId`가 일치하는지 확인합니다. 다른 회차 DOM을 재사용하면 안 됩니다.

`core.freshVideo()`는 `PlayerUtil` 또는 광고 여부에 따른 `FreePlayerUtil`에서 화질별 ItemId를 얻고 `PlayURLUtil` 계열을 조회합니다. `HD → MD → SD` 순서로 전체 영상을 선택합니다. MBC의 HD/MD/SD 표기는 앱에서 초고화질/고화질/일반화질로 표시하며 실제 해상도 측정값과는 다릅니다.

### 영상 전달

로그인·재생 정보는 Opera MAIN world의 XMLHttpRequest로 요청하며 credentials를 먼저 포함합니다. 일부 cross-origin 네트워크/CORS 실패에서는 익명 요청으로 한 번 전환합니다. 이 경우 계정 권한이 유지된다고 가정하면 안 됩니다.

영상 바이트는 Opera에서 `withCredentials:false`인 XHR로 읽습니다. 현재 서버에서 브라우저만 한국 VPN을 쓰고 일반 다운로드 회선으로 요청하면 403이 발생해 이 구조가 필요했습니다.

`media-relay.cjs`가 작업별 임시 localhost 주소로 재생 목록·하위 URI를 변환하고, yt-dlp는 그 주소를 읽습니다. 4MiB 단위 범위 요청, 숨겨진 Content-Range, 416 종료, 개별 중단을 처리합니다. 확장 인플라이트는 최대 8개입니다. API/응답/본문 크기 제한과 허용 URL 검사를 유지하세요. HLS 암호화/DRM 보호 응답은 지원하지 않습니다.

### 보조 탭

HTML 조회는 문서용 보조 탭 하나를 직렬 재사용합니다. 영상 요청은 해당 문서 탭의 navigation과 충돌하지 않게 별도로 처리합니다. 탭 생성·로딩 Promise를 공유해 병렬 요청이 새 탭을 계속 만들지 않게 합니다. 작업이 없는 상태가 약 15초 지속되면 앱 소유의 비활성 보조 탭을 정리합니다.

탭 ID는 확장의 session storage에 남겨 서비스 워커 재시작 때 복구합니다. 사용자가 선택한 탭은 소유권을 해제합니다. Opera가 `url:''`/미지정/`about:blank`와 `pendingUrl`만 주는 경우 실제 로딩을 기다려야 하며, 빈 값에 `new URL()`을 호출하면 안 됩니다.

## 검사 명령과 기록

기본 검사는 `node scripts/test.cjs`입니다. 현재 총 **48개**입니다. 다음은 Windows 바이너리 또는 실제 네트워크를 별도로 사용하는 검사입니다.

```powershell
node tools/sbs-vod-downloader/fragment-smoke.cjs
node tools/mbc-vod-downloader/media-smoke.cjs
& '.\tools\desktop-transfer\node_modules\electron\dist\electron.exe' '.\tools\sbs-vod-downloader\ui-stability-check.cjs'
```

`fragment-smoke.cjs`: 로컬 합성 HLS 서버와 실제 바이너리를 사용합니다. 앞 조각 지연, 병렬 요청 수·미병합 파일 수, 누락 실패를 검사합니다. 실패한 파일 끝에 미확정 꼬리를 넣고 복구한 뒤 정상 다운로드와 디코딩한 프레임 해시를 비교합니다.

`media-smoke.cjs`: MBC의 바이트 릴레이와 실제 yt-dlp/FFmpeg를 합성 영상으로 검사합니다. 실제 MBC 로그인/VPN 성공 검사가 아닙니다.

`ui-stability-check.cjs`: 기존 브라우저를 조작하지 않는 숨긴 Electron 창에서 대량 목록·작업 행의 재사용과 선택·중단을 검사합니다.

`browser-check.cjs`, `live-media-check.cjs`는 탐색 과정의 수동 검사 도구입니다. 특히 MBC `browser-check.cjs`의 mock은 현재 helper-tab API와 맞지 않는 부분이 있으므로 기본 검사처럼 성공한다고 가정하지 마세요. 실제 MBC 사이트 검사는 한국 접속·서비스 상태에 따라 결과가 달라집니다.

기록 파일은 `docs/validation`에 원문으로 보존했습니다. 원래 작업 PC의 경로가 들어 있으며 새 PC에서 같은 경로를 만들라는 뜻은 아닙니다.
