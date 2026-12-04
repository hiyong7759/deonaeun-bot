# 업무 도우미 (사내 Claude 채팅)

접속 주소: https://chat.hiyong.xyz (허용 IP 에서만 열림. `wrangler.toml` 의 `routes` 로 연결)

로그인 없이, **허용한 공인 IP 에서만** 열리는 Claude 채팅 + 정보 게시판. Cloudflare Workers 하나로 돌아간다.

```
외부망 PC ─(허용 IP 만 통과)→ Worker ─→ Claude API
                               └→ D1(대화·사용량·게시판)
수집 PC(국내) ─ fetch_boards → push_board ─→ Worker /api/ingest(토큰)
```

## 기능

- 모델 선택(Opus 5.5 기본 · Sonnet 5.5 · Haiku 5.5 · Fable 5.2), 생각 깊이, 웹 검색 켜기/끄기
- 답변 스트리밍, 마크다운·표·코드 복사, 생각 과정 보기, 웹 검색 출처 표시
- 파일 첨부: PDF·이미지(Anthropic Files API), Word(.docx)·텍스트(브라우저에서 글자만 뽑아 전달)
- 대화 목록·이어쓰기(서버 D1 저장), 삭제 시 올려 둔 파일도 함께 삭제
- 사용량 집계(추정), 월 예산·1인 일일 한도·사용 가능 모델 제한
- 정보 게시판: 수집 결과 조회·검색, "채팅에 붙이기"

## 설치 (한 번만)

```bash
cd chat && npm ci
npx wrangler login                       # 브라우저로 Cloudflare 로그인
npx wrangler d1 create deonaeun-chat     # 출력된 database_id 를 wrangler.toml 에 붙여 넣는다(이미 반영돼 있으면 건너뜀)
npx wrangler d1 migrations apply deonaeun-chat --remote

# 비밀 값 — 각각 실행하면 값을 물어본다(코드·저장소에 남지 않는다)
npx wrangler secret put ANTHROPIC_API_KEY   # Anthropic 콘솔의 API 키
npx wrangler secret put ALLOWED_IPS         # 허용 공인 IP. 쉼표로 여러 개, 대역은 203.0.113.0/24 형식
npx wrangler secret put INGEST_TOKEN        # 게시판 올리기용. 24자 이상 무작위 문자열

npm run deploy                           # 화면 파일을 코드에 내장한 뒤 배포(build → wrangler deploy)
```

**허용 IP 는 저장소가 아니라 Cloudflare 비밀 값에 둔다**(저장소가 공개일 수 있어서). 공인 IP 가 바뀌면 `npx wrangler secret put ALLOWED_IPS` 를 다시 하거나 Cloudflare 대시보드(Workers → 설정 → 변수 및 비밀)에서 값만 고치면 즉시 반영된다. 재배포는 필요 없다.

허용 목록이 비어 있으면 아무도 못 들어온다(닫힌 상태가 기본).

화면 파일(`public/`)은 정적 파일 업로드 기능을 쓰지 않고 `src/assets.generated.ts` 로 코드에 내장해서 올린다. 이 파일은 자동 생성이라 저장소에 없다. `npm run dev`·`npm run deploy`·`npm run typecheck` 가 알아서 만든다. Cloudflare 의 Git 연동 빌드를 쓴다면 빌드 명령을 `npm run build` 로 지정한다.

## 설정 (`wrangler.toml` 의 `[vars]`)

| 이름 | 기본 | 설명 |
|---|---|---|
| `DEFAULT_MODEL` | claude-opus-5-5 | 처음 선택돼 있는 모델 |
| `ENABLED_MODELS` | (전부) | 쓸 수 있는 모델을 줄일 때. 예: `claude-opus-5-5,claude-sonnet-5-5` |
| `MONTHLY_BUDGET_USD` | 80 | 추정 사용액이 이 값에 닿으면 새 요청을 막는다 |
| `BUDGET_RESET_DAY` | 1 | 크레딧이 초기화되는 날(1~28, 한국시간). 이 날부터 합산 |
| `DAILY_USER_LIMIT_USD` | 0 | 1인 하루 상한. 0 이면 제한 없음 |

사용해 보고 제한하려면 `ENABLED_MODELS`(비싼 모델 빼기)와 `DAILY_USER_LIMIT_USD` 를 고치고 다시 배포하면 된다.

## 정보 게시판 채우기

수집은 **국내 IP 에서** 돌려야 한다(공공기관 사이트 일부가 해외 IP 를 막는다). 수집 PC 의 저장소 루트 `.env` 에:

```
BOARD_URL=https://<배포된 주소>
INGEST_TOKEN=<위에서 넣은 토큰과 같은 값>
```

```bash
node scripts/fetch_boards.mjs --emit-all     # 처음 한 번: 지금 목록 전부
node scripts/push_board.mjs
# 이후 정기 실행: 새 글만 뽑아서 올린다
node scripts/fetch_boards.mjs && node scripts/push_board.mjs
```

`/api/ingest` 는 허용 IP 검사를 하지 않고 토큰으로만 막는다(수집 PC 가 회사 IP 가 아닐 수 있어서).

## 로컬에서 돌려 보기 (실제 API 키·비용 없이)

```bash
cd chat
printf 'ANTHROPIC_API_KEY=x\nANTHROPIC_BASE_URL=http://127.0.0.1:8799\nDEV_ALLOW_ALL=1\nINGEST_TOKEN=test-ingest-token-0123456789abcdef\n' > .dev.vars
npx wrangler d1 migrations apply deonaeun-chat --local
node test/mock-anthropic.mjs &     # 모의 Anthropic 서버
npm run dev -- --local &           # http://localhost:8787
node test/smoke.mjs                # 통합 테스트
```

`DEV_ALLOW_ALL=1` 은 로컬 전용이다. 배포 설정에 넣지 않는다.

## 알아둘 점

- **사용자 구분은 입력한 이름뿐이다.** 같은 IP 안에서 남의 이름으로 들어오면 그 사람 대화가 보인다. IP 로 막는 구조라서 로그인 수준의 보호는 아니다.
- **Workers 무료 요금제는 요청당 CPU 10ms 제한**이 있어, 긴 스트리밍에서 오류가 날 수 있다. 그러면 Workers 유료(월 $5)로 올린다.
- 사용액은 **토큰 수 × 단가로 계산한 추정치**다. 실제 청구액은 Anthropic 콘솔 기준이다.
- 올린 PDF·이미지는 90일 뒤 Anthropic 쪽에서 만료된다. 그 뒤로는 해당 첨부가 있는 옛 대화를 이어 쓸 수 없다.
- 모델이 요청을 안전 정책으로 거절하면 같은 계열의 다른 모델이 이어서 답할 수 있다(Haiku 제외). 화면 아래에 "다른 모델로 이어서 답함"이 표시된다.
- `public/vendor/` 는 외부망에서 CDN 이 막혀도 동작하도록 라이브러리를 복사해 둔 것이다(`npm run vendor`).

## 로그인·신고 운영

- 팀원은 `src/auth.ts` 의 `DEFAULT_MEMBERS`(또는 `MEMBERS` 변수, 쉼표 구분)로 정한다. 처음 접속한 사람이 자기 이름을 고르고 비밀번호를 정하며(6자 이상, PBKDF2 해시로 저장), 이후엔 같은 비밀번호로 들어온다. 로그인 유지 90일, 5번 틀리면 10분 잠김.
- 비밀번호를 잊었을 때: `npx wrangler d1 execute DB --remote --command "DELETE FROM users WHERE name='이름'; DELETE FROM sessions WHERE user='이름'"` → 다음 접속 때 다시 정한다.
- DB 변경(마이그레이션)은 배포 전에 `npx wrangler d1 migrations apply DB --remote`.
- 신고는 앱의 「신고·개선」 화면에서 본다. 개발자가 한꺼번에 읽을 때: `npx wrangler d1 execute DB --remote --command "SELECT id,user,category,severity,title,body,status FROM reports WHERE status='open' ORDER BY id"`.
- 개선 고리: ① 답변 품질 신고 → AI 가 제안한 지침을 팀원이 「지침으로 채택」하면 이후 모든 대화의 시스템 프롬프트에 붙는다(최대 10개, 해제 가능). ② 오류·기능 신고 → 접수 상태로 쌓이고, 코드 수정은 개발 세션에서 위 쿼리로 읽어 고친 뒤 상태를 「해결」로 바꾼다.
