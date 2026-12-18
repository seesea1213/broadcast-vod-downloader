# 방송사 바로보기 프로그램 소스

SBS와 MBC의 Opera 연동 VOD 다운로더 전체 개발 소스입니다. 프로젝트 소유자가 동료의 Codex에서 조회·복제·수정할 수 있도록 공개한 2026-12-17 개발 스냅샷입니다.

| 프로그램 | 앱 버전 | Opera 확장 | 현재 동작 |
| --- | --- | --- | --- |
| SBS | **0.3.3** | **0.2.2** | 주소 조회는 Opera, 영상은 일반 회선. 기본 8개 병렬·미병합 조각 상한·이어받기. **버튼을 누를 때만 목록 조회** |
| MBC | **0.1.6** | **0.1.5** | 재생 정보와 영상 조각을 Opera의 네트워크 경로로 받아 로컬 릴레이로 전달. 방송별 동시 작업·개별 중단 |

## 동료 Codex에서 시작하기

```sh
git clone https://github.com/seesea1213/broadcast-vod-downloader.git
cd broadcast-vod-downloader
node scripts/test.cjs
```

먼저 [AGENTS.md](AGENTS.md), [개발 인수인계](docs/HANDOFF_KO.md), [알려진 제약과 미검증 항목](docs/KNOWN_ISSUES_KO.md)을 읽어 주세요. 실제 구현과 알려진 문제를 함께 기록했습니다. 미검증 동작을 지원 완료로 해석하지 마세요.

## Windows에서 실행·빌드

준비물은 Node.js 22 이상, npm, Python 3.10 이상, Opera입니다. 테스트한 Node 버전은 24.22.3, Electron은 45.4.1입니다.

```sh
# Electron 런타임 설치
npm run setup:electron

# 검증한 yt-dlp/FFmpeg와 라이선스 내려받기: GitHub 릴리스 자산 + SHA-256 확인
python scripts/setup-runtime.py

# 두 앱은 별도 실행
npm run start:sbs
npm run start:mbc

# Windows 포터블 배포본 생성
python tools/sbs-vod-downloader/build-portable.py
python tools/mbc-vod-downloader/build-portable.py
```

`tools/desktop-transfer`는 기존 빌드 경로를 보존하기 위한 **Electron 런타임 설치 위치**이며, 이 저장소에는 별도의 H-DISK 전송 프로그램 소스가 들어 있지 않습니다. 다운로드 실행 파일은 Git 히스토리에 넣지 않고 [검증 도구 릴리스](https://github.com/seesea1213/broadcast-vod-downloader/releases/tag/runtime-2026-12-17)로 제공합니다. 정확한 버전·체크섬은 [RUNTIME_VERSIONS.json](RUNTIME_VERSIONS.json)에 있습니다. SBS 조각 관리 모듈은 yt-dlp **2026.12.12**에 맞춰져 있으므로 다른 버전으로 임의 교체하면 호환성 오류를 표시합니다.

Opera 확장은 각 앱의 `opera-extension` 폴더를 `opera://extensions`의 개발자 모드에서 로드합니다. 앱마다 확장을 따로 설치하고 각 앱의 ‘Opera 열기·연결’을 누릅니다. MBC에서 한국 접속이 필요한 경우 실제 재생되는 Opera의 브라우저 VPN 연결을 사용합니다. 브라우저 확장 VPN과 PC 전체 VPN은 서로 다릅니다.

## 포함 범위와 설정

- `tools/sbs-vod-downloader`: 현재 SBS 앱·확장·조각 관리 Python 플러그인·빌드 스크립트·검사 전체.
- `tools/mbc-vod-downloader`: 현재 MBC 앱·확장·브라우저 바이트 릴레이·공개 목록 조회·실제 응답 fixture·검사 전체.
- `examples/local-settings/SBS.settings.json`: 소유자가 공개를 허용한 **현재 작업 PC의 설정 파일 원문**. 원격 서버의 최신 설정을 뜻하지 않습니다.
- `examples/local-settings/MBC.settings.example.json`: 이 PC에는 MBC 설정 파일이 없어 코드 기본값으로 작성한 예제입니다. 실제 계정 설정을 가져온 것처럼 꾸미지 않았습니다.
- `SOURCE_SNAPSHOT.json`: 원본 앱 소스 각 파일의 SHA-256과 버전. 앱 소스는 그대로 복사했으며 개발 문서를 별도로 추가했습니다.

앱 설정은 Electron 사용자 데이터 폴더의 `settings.json`입니다. 방송사 비밀번호를 앱 소스에 저장하는 구조는 아닙니다. MBC 로그인 쿠키는 Opera가 관리합니다. 소스 폴더에 없는 원격 서버 설정이나 실행 중인 Opera 세션을 이 저장소가 자동 복제하지는 않습니다. 설정 항목과 경로는 [설정 안내](docs/SETTINGS_KO.md)에 있습니다.

## 검증 상태

- SBS 자동 검사 **21개**, MBC 자동 검사 **27개**.
- 로컬 HLS 24초 영상: 실제 요청 8개 병렬, 앞 조각 지연 시 미병합 파일 적체 제한, 누락 조각 실패, 실패 후 이어받기.
- 이어받은 영상과 정상 다운로드 영상의 **120프레임 디코딩 해시 일치**.
- 실제 Electron 화면에 회차 1,500개·작업 1,200개를 넣고 200회 갱신: DOM 재사용, 선택 유지, 개별 중단, 행 정리 확인.

[검증 기록](docs/validation/)과 [추가 검사 명령](docs/HANDOFF_KO.md)을 참고하세요. 실제 방송 장시간 다운로드 속도, 과거 강제 종료의 정확한 원인, MBC 유료 계정의 최고 화질은 아직 모두 검증된 상태가 아닙니다.

## 라이선스·범위

프로젝트 고유 코드의 일반 공개 라이선스는 아직 별도로 지정하지 않았습니다. 이 공개는 소유자가 요청한 개발 인수인계를 위한 것입니다. Electron·yt-dlp·FFmpeg의 라이선스는 각 `THIRD_PARTY.txt`와 `bin`의 고지 파일을 따릅니다. 방송사와 제휴한 프로그램이 아니며 DRM 해제 기능은 지원하지 않습니다.
