# 로컬 설정과 데이터 흐름

같은 Windows 사용자로 실행한 다운로더와 업로더가 다음 기록을 공유합니다. Git으로 다른 PC를 준비하면 빈 작업 내역으로 시작합니다.

| 앱 | 파일 | 용도 |
|---|---|---|
| SBS 다운로더 | `%APPDATA%\SBS 무료 회차 다운로더\annual-v1.json` | 기본 폴더, 방송별 설정, 작업과 완료 내역 |
| MBC 다운로더 | `%APPDATA%\MBC 회차 다운로더\official-v2.json` | 폴더, 화질, 공식 전송과 완료 내역 |
| SBS 업로더 | `%APPDATA%\SBS 연도별 업로더\drafts.json` | 제목·소개·게시판 초안 |
| MBC 업로더 | `%APPDATA%\MBC 연도별 업로더\drafts.json` | 제목·소개·게시판 초안 |
| EBS 다운로더 | `%APPDATA%\EBS 다큐·기행 다운로더\annual-v1.json` | 작업과 완료 기록, 연도별 폴더와 설정 |
| EBS 업로더 | `%APPDATA%\EBS 연도별 업로더\drafts.json` | 제목·소개·게시판 초안 |
| 각 업로더 | `%LOCALAPPDATA%\SBS Year Uploader` 또는 `%LOCALAPPDATA%\MBC Year Uploader`, `%LOCALAPPDATA%\EBS Year Uploader` | 메타데이터 캐시와 `registrations\<키>\record.json` 게시 장부 |
| H-DISK | `D:\H-DISK Folder Uploader\accounts\<Windows 사용자>\uploader.ini` | 외부 프로그램의 계정과 FTP 설정 |
| File7 | `%LOCALAPPDATA%\H-DISK Folder Uploader\queue` | 외부 백업 작업자가 읽는 대기열 |

## 저장 위치와 디스크

- 운영 예시는 `D:\Downloads\SBS`와 `D:\Downloads\MBC`입니다. 새 PC에서는 앱의 **기본 폴더**로 선택하세요. 아래에 방송명과 연도가 붙습니다. **방송 전용 폴더**는 바로 아래에 연도가 붙습니다.
- MBC는 먼저 Opera가 받고 완료 파일을 검사한 뒤 대상 폴더에 확정합니다. Opera 저장 위치가 C라면 D를 지정해도 전송 중 C에 여유 공간이 필요할 수 있습니다. 기존 대기 작업의 경로와 새로 선택한 폴더를 구분하세요.
- 테스트 시 운영 프로필의 JSON을 덮어쓰거나 게시 장부를 비우지 마세요. `examples/local-settings`와 기존 `settings.json`은 이전판 참고 자료입니다. 새 상태 파일로 복사하지 마세요.

## 다운로드에서 게시까지

1. 대기 중인 같은 연도 작업을 보류하면 `status=중단`, `yearHeld=true`로 기록합니다. 현재 전송은 계속됩니다. **보류분 재개**로 해당 항목을 돌려놓습니다. 전체 연도 재개는 따로 보류한 연도도 포함합니다.
2. 업로더의 `library.py`가 방송과 연도별로 완료 기록을 묶습니다. 건너뛴 항목은 첨부에서 빼고, 진행·보류 또는 파일 누락이 있으면 게시를 막습니다. 작업에 넣지 않은 회차는 집계에 없으므로 연도 전체가 준비됐는지 사용자가 확인합니다.
3. 게시 확인 후 File7에 백업을 요청합니다. 파일별 백업 승인이 나면 해당 원본부터 영구 삭제됩니다. 게시 여부가 불명확하면 **결과 조회**, 백업 접수 실패 시 **백업 재시도**를 사용합니다.
4. 다운로더는 `state=done`이며 `postId`와 `archiveId`가 있는 장부의 `episodeIds`를 읽어 이미 게시된 회차를 제외합니다. 다른 PC나 다른 업로더의 등록 이력은 자동으로 합쳐지지 않습니다.

영상, 개인 설정, 인증 정보, 브라우저 프로필, 상태 파일과 외부 클라이언트는 공유 대상에서 제외합니다. 초기판 설정을 설명한 [이전 문서](https://github.com/seesea1213/broadcast-vod-downloader/blob/3e930186e8d7f0dcc2cee5ecc1b9a3be9b153308/docs/SETTINGS_KO.md)는 마이그레이션 참고용입니다.

## ODK와 EBS

EBS 0.3.1은 `annual-v1.json`이 없을 때 이전 `settings.json`을 읽습니다. 이후 설정과 작업은 `annual-v1.json`에 저장합니다. ODK는 Electron의 `userData` 아래 `settings.json`을 사용합니다. ODK의 앱 이름은 `ODK 본편 다운로더`이며 방송별 `programFolders`와 별도 `official-title-cache.json`을 사용합니다. EBS의 앱 이름은 `EBS 다큐·기행 다운로더`이며 공통 `folder`, 완료 기록, 같은 이름이 겹칠 때 사용하는 `names`를 저장합니다. 각 PC의 경로와 계정 정보는 새로 설정합니다. 로컬 캐시와 Opera 세션은 ODK·EBS 소스에 포함되지 않습니다.
