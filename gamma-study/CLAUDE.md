# gamma-study — 앱 안내

Dale's Class(Gamma Month 2) 교재 기반 영어 학습 앱. 공통 규칙은 상위 `../CLAUDE.md`를 따른다.

> 새 대화를 시작하거나 맥락이 줄어든 뒤에는 **`docs/HANDOFF.md`를 먼저 읽는다.** 확정된 결정과 남은 작업의 원본 기록이다.

## 실행
- 빌드 없는 단일 HTML(`index.html`, 바닐라 JS, CSS 직접 작성).
- `file://`로 열면 안 된다. `cd gamma-study && python3 -m http.server 8000` → `http://localhost:8000/`.

## 데이터 원칙 (중요)
- **교재 데이터는 저장소에 올리지 않는다.** `private-data/`에 두고 `.gitignore`로 제외한다(루트 `.gitignore`의 `*/private-data/`).
- 앱은 데이터를 내장하지 않는다. 사용자가 휴대폰에서 "데이터 불러오기"로 JSON 파일을 한 번 가져오고, 브라우저 IndexedDB(`gamma-study` DB)에 저장한다.
- 데이터 형식은 `docs/DATA-FORMAT.md` 참고.

## 저장소 키
- IndexedDB `gamma-study` › store `data` › key `main`: 불러온 교재 데이터 전체.
- localStorage 접두사 `gamma:` (진행, 오답, 설정, 테마). 모든 접근은 try/catch로 감싼다(헬퍼 `lsGet/lsSet/lsDel`).

## 기능 (현재 기준)
- 홈: 단어 / 구문 / Daily Review / 오답노트 4개 메뉴 + 다크 모드 알약.
- 단어: Flash card + TTS(Web Speech API) + 한글→영어 영작.
- 구문: 한글 → 영어 영작, 변형 (1)~(4).
- Daily Review: 97문장, 18 Day (Day 2~19. Day 1은 오리엔테이션이라 Review 없음). Day 구분은 PDF에서 **굵은 글씨로 표시된 문장이 각 Day의 첫 문장**인 기준이다 (1, 6, 11, 16, 21, 28, 33, 38, 43, 48, 53, 58, 63, 68, 73, 83, 88, 93번). 그래서 Day 5는 7문장, Day 15는 10문장이다. 시작·끝 Day 선택, 순서/랜덤. 한글 번역은 생성본(`generated`).
- 오답노트: 영작 채점에서 틀리면 자동 추가, 맞히면 제거.

## 작업 규칙
- 모바일 우선(390px·360px, 가로 넘침 없음, 터치 44px 이상).
- 교재 원문(`en`, `ko`)은 그대로 보존한다. 생성한 한글에는 `generated: true`를 붙인다.
- 원본 오타를 고치면 `note`에 원문과 수정 내용을 적는다.

## 테스트
- E2E: `cd tests/e2e && npm install && npm test` (Playwright, 로컬 Chrome 사용). 교재 데이터는 `private-data/gamma-data.json`에서 읽어 테스트 중에만 브라우저에 넣는다.
- 수정 후 E2E를 실행하고 통과 개수를 보고한다.

## 문제 화면 UI 가이드
- **UI를 고치기 전후에는 `docs/UI-GUIDE.md`를 확인한다.** 정렬·버튼 크기·글자 크기·간격 기준과 점검 절차가 있다. 같은 지적을 반복하지 않기 위한 목록이다.
- 학습·Flash 화면: 상단은 ✕(홈) + 진행 막대, 안내 배너, 둥근 카드, 하단 고정 버튼. 전역 헤더(다크 모드)는 숨긴다.
- 듣기 버튼은 흰 카드 배경 + 네이비 테두리 + "🔊 듣기"(18px, 굵게), 높이 52px, 다음 버튼과 3:7 비율이다 (2026-11-29 변경, 노란 원형 버튼 폐지).
- 영작은 정답 공개 후, Flash card는 뒷면이 보인 뒤에만 노출하고 **눌렀을 때만** 재생한다(카드 뒤집기로 자동 재생하지 않음).
- 색은 네이비 계열(`--accent`, `--navy`), 정답·오답 표시만 초록·빨강.
