# SBS·MBC·ODK·EBS 다운로더와 SBS·MBC·EBS 연도별 업로더

Windows용 다운로더 4개와 연도별 업로더 3개의 개발 소스입니다. **[동료 Codex에게 전달할 작업 안내](docs/HANDOFF_KO.md)** 에서 시작하세요. 복사할 첫 요청, 실행·빌드 명령, 변경할 파일, 검사 범위를 정리했습니다.

| 프로그램과 사용법 | 앱 | Opera 확장 | 주요 동작 |
|---|---|---|---|
| [SBS 다운로더](tools/sbs-vod-downloader/README_KO.md) | 0.4.4 | 0.2.2 | 무료 회차 선택, 병렬 전송, 제공 중단 회차 자동 건너뛰기와 개별 재시도 |
| [MBC 다운로더](tools/mbc-vod-downloader/README_KO.md) | 0.2.3 | 0.2.1 | Opera 공식 다운로드, 초고화질 우선 또는 화질 지정 |
| [ODK 다운로더](tools/odk-vod-downloader/README_KO.md) | 0.1.4 | 해당 없음 | 내장 브라우저, 방송사별 회차 제목과 방송일 대조, 8개 조각 병렬 처리 |
| [EBS 연도별 다운로더](tools/ebs-vod-downloader/README_KO.md) | 0.3.1 | [0.2.0](tools/ebs-vod-downloader/opera-extension) | 연도별 보류·재개, 같은 묶음 선택, MP4 최대 16구간 및 두 편 동시 전송 |
| [SBS 업로더](tools/sbs-year-uploader/README_KO.md) | 0.1.1 | 해당 없음 | SBS 완료 기록에서 연도별 글과 첨부 구성 |
| [MBC 업로더](tools/mbc-year-uploader/README_KO.md) | 0.1.1 | 해당 없음 | MBC 완료 기록에서 연도별 글과 첨부 구성 |
| [EBS 업로더](tools/ebs-year-uploader/README_KO.md) | 0.1.0 | 해당 없음 | 방송과 연도별 게시 초안, 대표 이미지와 소개, 게시 기록 및 File7 연동 |

**[EBS 다운로더·업로더 인수인계](docs/EBS_HANDOFF_KO.md)**에서 새 PC 설정과 모의 시험, 게시 장부 연동, File7 백업 조건을 확인하세요.

**[ODK·EBS 개발 안내](docs/ODK_EBS_KO.md)**에서 실행 방법, 제목·폴더 처리 코드, 검사 명령과 빌드 방법을 확인하세요. 두 앱만 검사하려면 `node scripts/test.cjs odk ebs`를 실행합니다.

SBS·MBC·EBS 다운로더는 대기 중인 회차를 연도별로 보류·재개할 수 있습니다. 업로더는 기본 제목, 대표 이미지 한 장과 프로그램 소개를 준비합니다. 제목과 소개는 수정할 수 있습니다.

**운영 주의** — 게시 확인 후 File7 작업자가 각 파일의 백업 저장을 승인하면 해당 원본을 휴지통 없이 삭제합니다. 개발 검사는 아래 명령으로 실행하세요. 공용 업로더의 H-DISK 클라이언트와 File7 작업자는 별도 설치가 필요하며 이 저장소에는 포함되지 않습니다.

## 새 PC에서 먼저 실행할 검사

Node.js 22 이상과 Python 3.12를 준비합니다. 아래 검사는 npm 설치, 로그인, 영상 파일 없이 실행됩니다.

~~~sh
git clone https://github.com/seesea1213/broadcast-vod-downloader.git
cd broadcast-vod-downloader
node scripts/test.cjs
python scripts/test-uploaders.py
~~~

2026-12-18 Windows에서 모의 속도 시험을 포함해 다운로더 129개, 로컬 클라이언트를 이용해 업로더 38개가 통과했습니다. 기본 환경에서는 속도 시험 1개와 외부 클라이언트가 필요한 검사 15개를 건너뜁니다. 실제 서비스 전송은 이 검사에 포함되지 않습니다.

- [AGENTS.md](AGENTS.md)와 [개발 인수인계](docs/HANDOFF_KO.md)에서 코드 변경 규칙과 설치 방법을 확인하세요.
- [설정과 데이터 위치](docs/SETTINGS_KO.md), [제약과 검증 범위](docs/KNOWN_ISSUES_KO.md)를 참고하세요.
- 다운로더 도구는 [런타임 릴리스](https://github.com/seesea1213/broadcast-vod-downloader/releases/tag/runtime-2026-12-17)와 [버전 및 체크섬](RUNTIME_VERSIONS.json)으로 관리합니다. `SOURCE_SNAPSHOT.json`은 SBS·MBC 12월 17일 초기판 기록입니다. [ODK·EBS 소스 목록](ODK_EBS_SNAPSHOT.json)에는 12월 18일 공개한 파일별 SHA-256이 있습니다.

프로젝트 고유 코드의 일반 배포 라이선스는 지정하지 않았습니다. Electron·yt-dlp·FFmpeg 등의 고지는 각 앱의 `THIRD_PARTY.txt`와 런타임 고지 파일을 확인하세요. 방송사와 제휴한 프로그램이 아니며 DRM 해제를 지원하지 않습니다. 저장·배포 권한이 있는 자료에만 사용하세요.
