# deonaeun-bot

사내 메신저(네이버웍스) 봇으로 보낼 정보를 수집·정리하는 도구.

## 현재 범위

**B. 업계뉴스·기술동향 브리핑** — UI/UX 부서용. RSS 수집 → 선별·요약 → 발송.

검증 단계라 발송은 메일로 하고, 결과가 쓸 만하면 네이버웍스 봇으로 옮긴다.

## 사용

```bash
node scripts/fetch_feeds.mjs --days 14 --out data/items.json
```

- 소스 목록: `scripts/sources.json`
- 출력: 수집 리포트(소스별 파싱/신규 건수) + 항목 JSON

## 소스 현황

봇 차단으로 RSS를 쓸 수 없는 곳: 요즘IT(405), NAVER D2(403), 우아한형제들(403).

## 다음

- 선별·요약 단계 (Claude API)
- 메일 발송
- 정기 실행 (GitHub Actions cron)
- A. 입찰공고(나라장터) — 보류
- C. 충북혁신도시 공지 변경 감지 — 보류
