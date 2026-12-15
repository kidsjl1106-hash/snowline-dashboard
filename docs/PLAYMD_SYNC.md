# PlayMD 자동 동기화

PlayMD "매출목표대비실적"(xsta5602q) 데이터를 매일 오전 8시(한국시간)에 가져와
대시보드가 읽는 팀 목표 시트에 기록합니다. 코드: `google-apps-script/PlayMdSync.gs`

## 팀 매핑

| PlayMD 팀 | 코드 | 시트 |
|---|---|---|
| 영업1팀(온라인) | 05 | 영업1팀목표DB |
| 영업2팀(국내영업) | 01 | 영업2팀목표DB |
| 영업3팀(OEM) | 02 | 영업3팀목표DB |
| 영업4팀 | 15 | 영업4팀목표DB |
| 해외영업팀 | 03 | 해외영업팀목표DB |
| 직영점 | 06 | 직영점매출목표DB |

## 설정 순서

1. Apps Script 편집기에서 `+ > 스크립트`로 `PlayMdSync` 파일을 만들고 `PlayMdSync.gs` 내용을 붙여넣은 뒤 저장합니다. (Code.gs와 같은 프로젝트)
2. `프로젝트 설정 > 스크립트 속성`에 아래 값을 **직접** 입력합니다. 저장소나 코드에는 넣지 않습니다.
   - `PLAYMD_MEMBER_ID`, `PLAYMD_MEMBER_PASSWORD`, `PLAYMD_USER_ID`, `PLAYMD_USER_PASSWORD`
   - `PLAYMD_SYNC_MODE` = `test`
3. 함수 `playMdSyncNow` 실행 → 처음 한 번 권한 승인 → `PlayMD_테스트` 시트 확인
4. 함수 `playMdCompareWithSheets` 실행 → `실행 로그`에서 기존 시트와 차이 확인
5. 문제가 없으면 `PLAYMD_SYNC_MODE` 를 `live` 로 바꾸고 `playMdInstallDailyTrigger` 실행

## 동작

- live 모드: 각 팀 시트의 2~10행, A~Q열을 덮어씁니다(1행 머리글 유지). 그 아래 행과 R열 이후는 건드리지 않습니다.
- 실행 결과는 `PlayMD_동기화로그` 시트에 남고, 실패하면 Apps Script가 실패 메일을 보냅니다.
- 시간 트리거는 8시~9시 사이에 실행됩니다(Apps Script 특성).
- 끄기: `playMdRemoveTriggers` 실행

## 주의

- PlayMD 화면/주소가 바뀌면 로그인 또는 조회가 실패할 수 있습니다. 로그 시트를 확인하세요.
- PlayMD가 동일 계정의 중복 로그인을 막는 경우, 8시 동기화 때 같은 계정으로 접속 중인 브라우저가 로그아웃될 수 있습니다. 가능하면 동기화 전용 사용자 계정을 쓰세요.
