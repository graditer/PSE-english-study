# 교재 데이터 형식 (gamma-data.json)

교재 원문에서 만든 문항 데이터다. 앱은 이 파일을 휴대폰에서 한 번 불러와 IndexedDB에 저장한다.
**이 파일은 저장소에 올리지 않는다** (`private-data/`, `.gitignore` 제외).

## 기본 원칙

- **한 줄 = 한글 → 영작 1문제.** 구문 ①의 (1)~(4)도 각각 독립된 문항이다.
- 채점은 입력값을 정규화(소문자, 구두점, `n't` → ` not`)한 뒤 `answers` 중 하나와 같으면 정답이다.
- 원문(`en`, `ko`)은 그대로 둔다. 제가 만든 값은 `source: "generated"`로 표시한다.

## 최상위 구조

```json
{
  "version": 1,
  "title": { "prefix": "PSE - The", "name": "Gamma Study" },
  "source": { "class": "GM2 Class Materials (오프라인용).pdf", "review": "GM2 Daily Review.pdf" },
  "items": [ ... ]
}
```

- `title` (선택): 홈 화면 제목과 브라우저 탭 이름. `prefix` + ` ` + `name`으로 표시한다. 없으면 `PSE - The` + `Study`로 표시한다.
  - 교재마다 이 항목만 바꾸면 된다. 예: Beta 교재는 `"name": "Beta Study"` → "PSE - The Beta Study".

## 문항 (item)

| 필드 | 필수 | 설명 |
|---|---|---|
| `id` | ✔ | 고유 번호. 오답노트와 진행 저장에 쓴다. |
| `kind` | ✔ | `vocab`(단어) · `pattern`(구문 ①: 변형 4개) · `sentence`(구문 ②: 번호 한 줄 문장) · `sentence_alt`(구문 ③: 한글 표현 2개 + 영어 1개) · `dialogue`(구문 대화: A/B 한 턴) · `review`(Daily Review) · `feeling`(느낌표현: 단어 학습모드 안, 영작·플래시카드 모두 사용, 한글 뜻은 생성본, `req`로 채점) |
| `book` | ✔ | `class`(Class 교재) · `review`(Daily Review 교재). Day 번호 체계가 다르므로 구분한다. |
| `day` | ✔ | 교재 안의 Day 번호. class는 01~20(10 없음). review는 1~9, 11~19 (단어·구문 Day와 주제를 맞춘 번호, 2026-12-04 재배치). |
| `ko` | ✔ | 화면에 보여 줄 한글 |
| `ko_alt` | ③만 | 같은 영어에 대한 두 번째 한글 표현. 화면에 `ko`와 함께 보여 준다. |
| `en` | ✔ | 기준이 되는 영어 표현/문장 |
| `answers` | ✔ | 허용 정답 목록(정규화 후 비교). 아래 "정답 규칙" 참고 |
| `source` | ✔ | `original`(원문 한글) · `generated`(제가 만든 한글) |
| `group` | 패턴만 | 같은 문장의 (1)~(4)를 묶는 번호. 예: `p01:01` |
| `role` | 대화만 | `A` 또는 `B` |
| `context` · `context_role` | 대화만 | 앞 턴의 영어와 화자. 영작 화면에 위쪽 맥락으로 보여 준다. 첫 턴에는 없다. |
| `frame` | 패턴만 | `statement`(평서) · `question`(의문) · `negative`(부정) · `negative_question`(부정 의문) |
| `n` | review만 | Review 문장 번호 (1~97). 두 줄짜리 문장을 나눈 항목(`r033-1`, `r033-2` 등)도 같은 `n`을 쓴다. |
| `note` | 선택 | 원문 수정 등 기록 (예: `en_original`에 원문을 남긴다) |
| `answers_mode` | 선택 | `ordered_words`: 자리표시가 있는 단어. 정답 단어가 순서대로 들어 있으면 맞은 것으로 본다. 기본값(없음)은 정규화 후 완전 일치. |

## 예시

```json
{ "id": "v01:04", "kind": "vocab", "book": "class", "day": 1,
  "ko": "집중하다", "en": "pay attention / focus / concentrate",
  "answers": ["pay attention", "focus", "concentrate"], "source": "original" }

{ "id": "p01:01:question", "kind": "pattern", "book": "class", "day": 1,
  "group": "p01:01", "frame": "question",
  "ko": "너 일주일에 한 번 친구들 봐?", "en": "Do you see your friends once a week?",
  "answers": ["Do you see your friends once a week?"], "source": "generated" }

{ "id": "r011", "kind": "review", "book": "review", "day": 3, "n": 11,
  "ko": "조심해! 컵 떨어지겠다!", "en": "The cup is going to fall!",
  "answers": ["The cup is going to fall!"], "source": "generated",
  "note": "원문 오타 수정 (tot → to)", "en_original": "The cup is going tot fall!" }
```

## 정답 규칙 (answers)

원문 표기를 다음 규칙으로 펼친다.

- `a / b` (대괄호 밖): 대체 표현. 둘 중 어느 것이든 정답 → `["a", "b"]`
- `[x / y]` (대괄호): 선택지. 하나만 고르면 정답 → `break [the law / a promise]` → `break the law`, `break a promise`
- `skip (a meal)`: 괄호는 있을 때와 없을 때 모두 정답 → `skip`, `skip a meal`
- 품사 표기(`N.`, `V.`, `adj.`, `PVt(i).` 등)는 떼고 영어 표현만 쓴다.
- **줄임말은 풀어 쓴 형태와 같은 답이다 (2026-12-02).** 입력과 정답 양쪽을 같은 규칙으로 펼쳐서 비교한다. `'re`→are, `'ve`→have, `'m`→am, `'ll`→will, `let's`→let us. 대명사 뒤의 `'s`(it, he, she, that, there, what, who, where, here, this, how, when, which)는 is·has 둘 다 인정한다. 소유격(`driver's`)은 바꾸지 않는다. `n't`, `can't`, `won't`는 기존 규칙대로다.
- `s/o`, `s/t`, `N`, `kg` 같은 **불특정 자리표시는 정답에서 뺀다.** 예: `pay s/o back` → `pay back`. 이 항목은 `answers_mode: "ordered_words"`로 표시하고, 입력에 정답 단어가 순서대로 들어 있으면 맞은 것으로 본다. (예: `pay him back`, `pay my friend back` 모두 정답) 자리표시가 있는 항목은 57개다.

## 한글 뜻 규칙

- 원문 한글은 그대로 둔다. 앞에 붙은 `(~에게)`, `~의`는 한글 쪽에 둔다.
- 구문 ①의 (2)~(4) 한글은 제가 만든 값(`source: "generated"`)이고, 사용자 검수를 거쳐 그대로 쓴다.
- Daily Review 한글도 제가 만든 값이며 같은 방식으로 그대로 쓴다.

## 현재 데이터 (2026-11-29 기준)

| 종류 | 개수 | 비고 |
|---|---|---|
| vocab (단어) | 647 | 뜻 없는 소제목 1개는 제외. Day 21 "※ 동사의 과거분사 3단계" 300개 포함 (2026-12-07, 생성본 한글) |
| pattern (구문 ①) | 108 | 27블록 × 4 |
| sentence (구문 ②) | 466 | 번호 한 줄 문장. 부사절 목록(`When I was…`), 표 제목, 잘린 문장은 제외 |
| sentence_alt (구문 ③) | 81 | `/`로 나뉜 한글 2개 + 영어 1개 |
| dialogue (대화) | 360 | 172개 대화의 턴. Dale's Class 페이지만 사용 |
| review (Daily Review) | 102 | 굵은 글씨 기준 18 Day, Day 1~9·11~19. 두 줄 문장 5개를 나눠 97→102 (2026-12-04) |
| **합계** | **1,860** | `source: "generated"` 포함 (2026-12-07 기준) |
| (추가) 구문 Oral Test | +200 → 2,218 | 2026-12-18. 구문 Day 21, `id o21:001`~`o21:200`, `kind: sentence`. 아래 "Oral Test" 참고 |

`answers_mode: "ordered_words"` 항목은 57개입니다.

**아직 넣지 않은 것:** ④(Delta Review 한 줄 쌍). 원시 데이터는 `private-data/phrases-raw.json`에 있습니다.

## Expressions (`expression`, 2026-12-02 추가)
- 교재 `GM2 Class Materials`의 Day별 **Expressions 박스**다. 15블록 (Day 01~06, 08, 09, 11, 13, 14, 16~19). Day 07·10·12·15·20에는 없다.
- `book: class`, `source: original`. 영어·한글은 교재 원문 그대로 둔다.
- 채점은 느낌표현과 같다: `req`(필수 단어 묶음, 순서대로). `answers`는 `[en]`으로 표시용만 둔다.
- 단어 학습모드 안에서 같은 Day의 **느낌표현 → Expressions → 단어** 순으로 출제한다. 영작·플래시카드 모두 사용.
- 포함 (2026-12-10 사용자 결정): Dale's Class의 구문 표현 전체. `think (that)`, `If` 예문, `be going to`·`will` 표 등 문법 표도 넣는다.
- 제외 (2026-12-10 사용자 결정): Delta Review, Mixing Challenge, Written Homework(연습 문제), Lincoln's Class 페이지, L 시리즈(듣기).
- `S + V ↗?`(Day 03, ~라고?)는 `req: []`로 둔다. 빈 `req`는 **아무 입력이나 맞는 것**으로 채점한다 (빈 칸만 아니면 맞음).
- 개수: 69개 (블록별 1~11개).

## 대화 규칙 (dialogue)

- 한 대화(`group`, 예: `dl01:29`)는 **턴 순서를 지킨다.** 턴 하나가 문항 하나다.
- 랜덤 출제는 **대화 묶음 단위**로만 섞고, 묶음 안의 A/B 순서는 그대로 둔다.
- 변형(①)은 묶음 안의 순서도 섞어도 된다.
- **Dale's Class 페이지의 대화만 쓴다.** Lincoln's Class 페이지(선생님 수업용)와 L 시리즈(듣기 대화)는 제외한다.
- 머리글이 없는 페이지(Day 19 1번)의 대화는 제외한다. 필요하면 따로 정한다.

## 학습주제

- `private-data/gamma-data.json`의 `topics`에 Day별 학습주제(원문)를 둔다. 설정 화면의 Day 선택 목록에 표시하는 용도다.
- 같은 Day 번호라도 섹션마다 이름이 다르면 `topics_by_section.<섹션>.<Day>`에 둔다 (예: `pattern.21` = "Oral Test Sentences for Gamma 200"). 이 값이 있으면 `topics`보다 우선한다. 단어 Day 21(과거분사)과 구문 Day 21(Oral Test)이 그 예다.

## Oral Test (구문 Day 21, 2026-12-18)
- 출처: `Oral Test for Gamma (2026년 12월) 200문장 (학생용).pdf` → `source.oral`.
- 번호 1~200, `id o21:NNN`, `kind: sentence`, `book: class`, `day: 21`, `source: original`. 한글·영문은 PDF 원문 그대로.
- 정답: `[A / B]` 선택지와 `(guys)` 같은 선택 단어는 모두 펼쳐 `answers`에 넣는다. 괄호 대체 영문(197, 198번)과 두 줄 영문(156, 175번)도 정답으로 넣는다.
- 줄바꿈 때문에 추출이 어긋난 7개(67, 79, 141, 156, 175, 197, 198)는 `note`에 보정 내역을 적었다.
- 학습 중 힌트는 제공하지 않는다 (효과가 없어 제거).

## 발음기호 (`ipa`, 단어만)
- 형식: IPA, 북미식(General American). 예: `"ipa": "/hæv ə blæst/"`. 강세는 `ˈ`(주), `ˌ`(부)로 표시.
- 기준: 항목의 첫 번째 정답(`answers[0]`)을 발음한다. 대괄호 대안은 첫 번째 것만 쓴다.
- 생성 방법: CMU Pronouncing Dictionary(미국 영어)를 IPA로 변환해 만들었다 (2026-11-30). 사전에 없는 항목(기호·숫자·약어 등 14개)은 `ipa`가 없다.
- `ipa_generated: true`. 사용자 검수 전이다.
- 느낌표현(`feeling`)에는 발음기호를 넣지 않는다 (사용자 결정, 2026-11-30).

## 느낌표현 채점 (`req`, kind `feeling`만)
- `req`: 필수 단어 묶음 배열. 묶음은 **입력에 순서대로** 있으면 된다. 묶음 안의 `|`는 택1, 축약형(I'm ↔ I am, It's ↔ It is)도 택1로 적는다.
- 자리표시(`S + V`, `V`, `~ing`, 괄호, 한글)는 채점하지 않는다. 추가 조건(최소 길이 등)은 없다.
- 예: `"req": ["It's all|It is all", "fault"]` → "its all his fault" 맞음, "It is my fault" 틀림.
- `answers`는 정답 표시용으로만 쓴다.
