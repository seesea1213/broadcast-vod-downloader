# 설정·로그인 상태 안내

## 현재 소스가 읽는 설정

두 앱은 Electron `app.getPath('userData')` 아래의 `settings.json`을 읽습니다. `app.setName()`은 SBS에서 `SBS 무료 회차 다운로더`, MBC에서 `MBC 회차 다운로더`입니다. Windows의 실제 위치는 설치·실행 방식에 따라 Electron에서 확인해야 하며 보통 사용자 프로필의 AppData/Roaming 아래입니다.

| 키 | 의미 |
| --- | --- |
| `folder` | 기본 저장 폴더 |
| `programFolders` | 프로그램 ID별 저장 폴더 |
| `concurrent` | 회차별 조각 수; SBS 1~8, 최초 새 방식 적용 시 8로 복원 |
| `parallelPrograms` | 동시 방송 수; SBS는 1~2 |
| `completed` | 회차 ID → 완료 파일 경로. 파일 존재 여부와 함께 중복을 판단 |
| `names` | 파일명 충돌 구분용 이름 → 회차 ID |
| `opera` | 사용자가 선택한 Opera 실행 파일 경로, 있는 경우 |
| `ffmpeg` | 사용자가 선택한 FFmpeg 실행 파일 경로, 있는 경우 |
| `fragmentWindowVersion` | SBS 병렬 조각 관리 설정 마이그레이션 표시 |

앱 실행 중 큐·AbortController·작업별 localhost 포트는 메모리 상태입니다. 새 버전 폴더에 소스만 복사한다고 진행 중 작업의 메모리 상태가 이식되지는 않습니다.

## 공개한 실제 설정

`examples/local-settings/SBS.settings.json`은 소유자가 공개를 허용한 작업 PC의 파일을 원문 그대로 복사했습니다. 폴더 경로·완료 파일·이름표를 가리지 않았습니다. 키 구성이 과거 버전의 형태일 수 있으며 실제 다운로드 서버의 현재 설정으로 단정하면 안 됩니다.

현재 작업 PC에는 MBC `settings.json`이 없어서 MBC는 기본값 예제를 제공했습니다. 존재하지 않는 로그인·설정을 실제 값처럼 만들어 넣지 않았습니다. 예제 파일을 동료 PC의 실제 설정에 자동으로 덮어쓰는 스크립트는 없습니다.

## Opera 확장·계정

- SBS 확장은 `chrome.storage.local`의 `sbsBridge`에 localhost 포트와 연결 키를 저장합니다.
- MBC 확장은 `mbcBridge`에 연결 정보와 마지막 페이지/탭 정보를, session storage의 `mbcHelperTabs`에 보조 탭 정보를 저장합니다.
- 연결 키는 각 앱 실행 시 무작위 생성됩니다. 공개 소스의 하드코딩 계정 키가 아닙니다.
- 방송사 계정 쿠키와 Proton 계정·연결은 Opera 프로필이 관리합니다. 이 앱 소스에는 방송사 계정 비밀번호를 받거나 별도 저장하는 설정 항목이 없습니다.
- 기존 Opera 브라우저 프로필 전체, 비공개 H-DISK 프로젝트의 접속 정보, 원격 서버의 실시간 상태는 이 두 프로그램 소스 폴더에 없으며 이번 저장소로 복제한 자료가 아닙니다.

동료는 자신의 Opera에서 방송사 로그인을 진행하고 자신의 실행 중 앱과 확장을 연결하면 됩니다. 소스에 계정 키를 추가해야 정상 작동하는 구조로 오해하지 마세요.
