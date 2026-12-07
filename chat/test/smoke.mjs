// 로컬 통합 테스트: `npm run dev` 와 `node test/mock-anthropic.mjs` 를 띄운 상태에서 실행한다.
import fs from 'node:fs';
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const LOG = process.env.MOCK_LOG || '/tmp/mock-requests.jsonl';
const USER = encodeURIComponent('테스터');
const H = { 'x-user-name': USER };
let fail = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail++; };
const mockReqs = () => fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

async function chat(body) {
  const res = await fetch(BASE + '/api/chat', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) return { status: res.status, json: await res.json() };
  const text = await res.text();
  const events = text.split('\n\n').filter((c) => c.startsWith('data: ')).map((c) => JSON.parse(c.slice(6)));
  return { status: res.status, events, text: events.filter((e) => e.t === 'text').map((e) => e.d).join(''), done: events.find((e) => e.t === 'done'), err: events.find((e) => e.t === 'error') };
}

console.log('1) 기본 대화·스트리밍·저장');
let r = await chat({ message: '안녕, 긴답 부탁', model: 'claude-opus-5-5', effort: 'high' });
ok(r.status === 200, '200 응답');
ok(r.events[0].t === 'meta' && r.events[0].conversationId, '첫 이벤트에 대화 id');
ok(r.events.some((e) => e.t === 'think') && r.events.some((e) => e.t === 'think_start'), '생각 과정이 스트리밍됨');
ok(r.text.includes('| 항목 | 값 |'), '본문이 스트리밍됨');
ok(r.done && r.done.cost > 0, `done 이벤트에 비용 (${r.done?.cost?.toFixed(5)})`);
const conv = r.events[0].conversationId;
let req = mockReqs().filter((x) => x.path?.startsWith('/v1/messages')).at(-1);
ok(req.body.model === 'claude-opus-5-5', '모델 전달');
ok(req.body.thinking?.type === 'adaptive' && req.body.thinking?.display === 'summarized', '적응형 생각 + 요약 표시');
ok(req.body.output_config?.effort === 'high', 'effort 전달');
ok(req.body.cache_control?.type === 'ephemeral', '자동 캐시');
ok(req.body.fallbacks === 'default' && req.headers.beta.includes('server-side-fallback-2026-07-01'), 'Opus: fallbacks=default + 베타 헤더');
ok(!('temperature' in req.body) && !req.body.tools, '불필요한 파라미터 없음');

console.log('2) 이어쓰기 — 이전 대화가 그대로 다시 전달되는가');
r = await chat({ conversationId: conv, message: '두 번째 질문', model: 'claude-sonnet-5-5' });
req = mockReqs().filter((x) => x.path?.startsWith('/v1/messages')).at(-1);
ok(req.body.model === 'claude-sonnet-5-5', '이어쓰기 중 모델 변경 반영');
ok(req.body.messages.length === 3, `히스토리 3개 메시지 (user, assistant, user) → ${req.body.messages.length}`);
const asst = req.body.messages[1];
ok(asst.role === 'assistant' && asst.content.some((b) => b.type === 'thinking' && b.signature === 'sig_mock'), '이전 답변의 thinking 블록이 서명과 함께 그대로 재전송됨');

console.log('3) 목록·조회');
let list = await (await fetch(BASE + '/api/conversations', { headers: H })).json();
ok(list.conversations.length === 1 && list.conversations[0].title.startsWith('안녕'), '대화 1개, 제목 자동');
const got = await (await fetch(`${BASE}/api/conversations/${conv}`, { headers: H })).json();
ok(got.messages.length === 4 && got.messages[3].meta.cost > 0, '메시지 4개 저장, 메타에 비용');
const other = await fetch(`${BASE}/api/conversations/${conv}`, { headers: { 'x-user-name': encodeURIComponent('다른사람') } });
ok(other.status === 404, '다른 사용자는 남의 대화를 못 봄');

console.log('4) 웹 검색');
r = await chat({ message: '최신 정보 검색해줘', model: 'claude-opus-5-5', webSearch: true });
req = mockReqs().filter((x) => x.path?.startsWith('/v1/messages')).at(-1);
ok(req.body.tools?.[0]?.type === 'web_search_20260209', 'Opus: web_search_20260209');
ok(r.events.some((e) => e.t === 'status' && e.d.includes('검색')), '검색 상태 이벤트');
ok(r.done.blocks.some((b) => b.type === 'web_search_tool_result'), '출처 블록 전달');
ok(r.done.tokens.searches === 1, '검색 횟수 집계');
r = await chat({ message: '검색해줘', model: 'claude-haiku-5-5', webSearch: true });
req = mockReqs().filter((x) => x.path?.startsWith('/v1/messages')).at(-1);
ok(req.body.tools?.[0]?.type === 'web_search_20250305', 'Haiku: 기본 web_search_20250305');
ok(!('fallbacks' in req.body) && !(req.headers.beta || '').includes('fallback'), 'Haiku: fallbacks 미사용');

console.log('5) 거절 처리');
const before = (await (await fetch(BASE + '/api/conversations', { headers: H })).json()).conversations.length;
r = await chat({ message: '거절테스트', model: 'claude-opus-5-5' });
ok(r.err && r.err.d.includes('안전 정책'), '거절 안내 메시지');
const after = (await (await fetch(BASE + '/api/conversations', { headers: H })).json()).conversations.length;
ok(after === before, '거절된 요청은 대화로 저장되지 않음');

console.log('6) 입력 검증');
r = await chat({ message: '', attachments: [] }); ok(r.status === 400, '빈 메시지 400');
r = await chat({ message: 'x', model: 'gpt-4' }); ok(r.status === 400, '없는 모델 400');
const noName = await fetch(BASE + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); ok(noName.status === 401, '이름 없으면 401');

console.log('7) 파일 첨부');
const pdf = Buffer.from('%PDF-1.4 mock');
let up = await fetch(BASE + '/api/upload', { method: 'POST', headers: { ...H, 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent('제안서.pdf') }, body: pdf });
let upj = await up.json(); ok(up.status === 200 && upj.fileId?.startsWith('file_mock_') && upj.kind === 'document', 'PDF 업로드 → file_id');
const tup = await fetch(BASE + '/api/upload', { method: 'POST', headers: { ...H, 'content-type': 'text/plain', 'x-file-name': encodeURIComponent('회의록.md') }, body: '가'.repeat(1_000_000) });
const tupj = await tup.json(); ok(tup.status === 200 && tupj.kind === 'document' && tupj.fileId, '긴 텍스트(3MB)도 파일로 올라감');
r = await chat({ message: '정리', attachments: [{ name: '회의록.md', kind: 'document', fileId: tupj.fileId }] });
ok(r.done && !r.err, '파일로 올린 긴 텍스트로 대화하고 저장까지 성공');
up = await fetch(BASE + '/api/upload', { method: 'POST', headers: { ...H, 'content-type': 'application/zip', 'x-file-name': 'a.zip' }, body: pdf }); ok(up.status === 415, 'zip 거부 415');
const steal = await fetch(BASE + '/api/chat', { method: 'POST', headers: { 'x-user-name': encodeURIComponent('다른사람'), 'content-type': 'application/json' }, body: JSON.stringify({ message: '남의 파일', attachments: [{ name: 'x.pdf', kind: 'document', fileId: upj.fileId }] }) });
ok(steal.status === 400, '다른 사람이 올린 파일 ID 는 첨부 불가');
const big = await fetch(BASE + '/api/chat', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ message: 'x', attachments: [1, 2, 3, 4, 5].map((i) => ({ name: i + '.txt', kind: 'text', text: '가'.repeat(390000) })) }) });
ok(big.status === 413, '저장 한도를 넘는 첨부는 보내기 전에 거절');
r = await chat({ message: '요약해줘', attachments: [{ name: '제안서.pdf', kind: 'document', fileId: upj.fileId }, { name: '메모.txt', kind: 'text', text: '회의 메모 내용' }], model: 'claude-opus-5-5' });
req = mockReqs().filter((x) => x.path?.startsWith('/v1/messages')).at(-1);
const uc = req.body.messages.at(-1).content;
ok(uc[0].type === 'document' && uc[0].source.type === 'file' && uc[0].source.file_id === upj.fileId, '문서가 file_id 로 전달');
ok(uc[1].type === 'text' && uc[1].text.includes('회의 메모 내용') && uc[1].text.includes('<attachment name="메모.txt">'), '텍스트 첨부가 인라인으로 전달');
const fconv = r.events[0].conversationId;
const del = await fetch(`${BASE}/api/conversations/${fconv}`, { method: 'DELETE', headers: H });
ok(del.status === 200, '대화 삭제');
ok(mockReqs().some((x) => x.method === 'DELETE' && x.path.includes(upj.fileId)), '삭제 시 Anthropic 에 올린 파일도 삭제');

console.log('8) 사용량·예산');
const usage = await (await fetch(BASE + '/api/usage', { headers: H })).json();
ok(usage.total > 0 && usage.byUser[0].user === '테스터' && usage.byModel.length >= 3, `사용량 집계 (합계 $${usage.total.toFixed(4)}, 모델 ${usage.byModel.length}종)`);

console.log('9) 게시판');
const items = [
  { key: 'k1', group: '제도', org: 'KRDS', board: '새소식', title: 'UI/UX 가이드라인 업데이트 안내', date: '2026-11-20', url: 'https://www.krds.go.kr/a', summary: '25년 8월 업데이트' },
  { key: 'k2', group: '충북', org: '충청북도', board: '고시/공고', title: '입찰 공고 100%_테스트', date: '2026-12-03', url: 'https://www.chungbuk.go.kr/b' },
];
let ing = await fetch(BASE + '/api/ingest', { method: 'POST', headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' }, body: JSON.stringify({ items }) });
ok(ing.status === 404, '토큰이 틀리면 404');
ing = await fetch(BASE + '/api/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + (process.env.INGEST_TOKEN || 'test-ingest-token-0123456789abcdef'), 'content-type': 'application/json' }, body: JSON.stringify({ items }) });
ok(ing.status === 200 && (await ing.json()).upserted === 2, '올리기 성공');
await fetch(BASE + '/api/ingest', { method: 'POST', headers: { authorization: 'Bearer ' + (process.env.INGEST_TOKEN || 'test-ingest-token-0123456789abcdef'), 'content-type': 'application/json' }, body: JSON.stringify({ items }) });
let bd = await (await fetch(BASE + '/api/board', { headers: H })).json();
ok(bd.total === 2 && bd.items[0].key === 'k2', '같은 key 를 다시 올려도 중복 없음, 최신순');
bd = await (await fetch(BASE + '/api/board?group=' + encodeURIComponent('제도'), { headers: H })).json(); ok(bd.total === 1, '그룹 필터');
bd = await (await fetch(BASE + '/api/board?q=' + encodeURIComponent('100%_'), { headers: H })).json(); ok(bd.total === 1, '검색어의 % _ 가 와일드카드로 해석되지 않음');
bd = await (await fetch(BASE + '/api/board?q=' + encodeURIComponent("' OR 1=1 --"), { headers: H })).json(); ok(bd.total === 0, 'SQL 주입 시도 무효');

console.log('11) 로그인·신고·지침');
const J = { 'content-type': 'application/json' };
let r11 = await (await fetch(BASE + '/api/members')).json();
ok(r11.members.length === 4 && r11.members[0].name === '조용희' && !r11.members[0].hasPassword, '팀원 4명 목록');
let l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '아무개', password: 'abcdef1' }) }); ok(l.status === 400, '목록에 없는 이름은 거절');
l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '조용희', password: '123' }) }); ok(l.status === 400, '처음 접속 비밀번호 6자 미만 거절');
l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '조용희', password: 'pass-1234' }) });
const ck = (l.headers.get('set-cookie') || ''); ok(l.status === 200 && !/Max-Age/.test(ck) && /sid=[0-9a-f]{64}/.test(ck) && /HttpOnly/.test(ck) && /SameSite=Strict/.test(ck), '처음 접속 시 비밀번호 설정 + 세션 쿠키');
const C = { cookie: ck.split(';')[0] };
const lr = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '조용희', password: 'pass-1234', remember: true }) });
ok(/Max-Age=7776000/.test(lr.headers.get('set-cookie') || ''), '로그인 유지를 켜면 90일 쿠키');
const lo = await fetch(BASE + '/api/logout', { method: 'POST', headers: { cookie: (lr.headers.get('set-cookie') || '').split(';')[0] } });
ok(/Max-Age=0/.test(lo.headers.get('set-cookie') || ''), '로그아웃하면 쿠키 삭제');
let me = await (await fetch(BASE + '/api/me', { headers: C })).json(); ok(me.user === '조용희', '쿠키로 본인 확인');
me = await (await fetch(BASE + '/api/me')).json(); ok(me.user === null && me.members.length === 4, '쿠키 없으면 로그인 필요');
l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '조용희', password: 'wrong-pass' }) }); ok(l.status === 401, '틀린 비밀번호 거절');
l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '조용희', password: 'pass-1234' }) }); ok(l.status === 200, '다시 같은 비밀번호로 로그인');
r11 = await (await fetch(BASE + '/api/members')).json(); ok(r11.members[0].hasPassword === true, '비밀번호 설정 여부 표시');
for (let i = 0; i < 5; i++) l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '정동현', password: 'x' }) });
// 정동현은 아직 비밀번호가 없으므로 위 시도는 설정 거절(400)일 뿐 — 잠금은 설정된 계정으로 확인
await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '최혜준', password: 'choi-1234' }) });
for (let i = 0; i < 5; i++) l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '최혜준', password: 'bad-' + i + 'xx' }) });
ok(l.status === 401, '5번째 실패 응답');
l = await fetch(BASE + '/api/login', { method: 'POST', headers: J, body: JSON.stringify({ name: '최혜준', password: 'choi-1234' }) }); ok(l.status === 429, '연속 실패 뒤 맞는 비밀번호도 잠금');

const draftReq = (messages, draft) => fetch(BASE + '/api/report/draft', { method: 'POST', headers: { ...H, ...J }, body: JSON.stringify({ messages, draft, includeContext: true, conversationId: conv, clientInfo: 'UA test' }) }).then((r) => r.json());
let d = await draftReq([{ role: 'user', text: '파일 올렸는데 답이 없어요 품질도 이상' }]);
ok(d.draft?.title && d.draft.category === 'quality' && d.draft.severity === 'medium' && d.draft.body.includes('증상') && d.cost > 0 && d.reply, 'AI 신고 정리(대화형)');
ok(mockReqs().some((q) => q.body?.model === 'claude-haiku-5-5' && JSON.stringify(q.body.messages).includes('최근 대화')), '정리 요청에 대화 일부가 포함됨');
let a1 = await draftReq([{ role: 'user', text: '모호한 불만' }]); ok(a1.ask && !a1.draft, '내용이 모호하면 한 번 되묻기');
let a2 = await draftReq([{ role: 'user', text: '모호한 불만' }, { role: 'ai', text: a1.ask, ask: true }, { role: 'user', text: '채팅 화면에서요' }]); ok(a2.draft && !a2.ask, '답한 뒤에는 바로 신고서 작성');
let a3 = await draftReq([{ role: 'user', text: '파일 문제' }, { role: 'ai', text: '(신고서 작성)' }, { role: 'user', text: '심각도 높음으로 바꿔줘' }], a2.draft); ok(a3.draft?.severity === 'high', '말로 수정 요청 반영');
ok((await draftReq([{ role: 'user', text: '' }])).error, '빈 입력 거절');
d = d.draft;
let sub = await fetch(BASE + '/api/reports', { method: 'POST', headers: { ...H, ...J }, body: JSON.stringify({ title: d.title, body: d.body, category: 'quality', severity: 'low', suggestion: '표는 꼭 필요할 때만 사용한다.', clientInfo: 'UA test' }) });
const sid = (await sub.json()).id; ok(sub.status === 200 && sid > 0, '신고 제출');
let rl = await (await fetch(BASE + '/api/reports', { headers: H })).json(); ok(rl.reports.length === 1 && rl.reports[0].status === 'open' && rl.reports[0].user === '테스터', '신고 목록');
let ad = await fetch(BASE + `/api/reports/${sid}/adopt`, { method: 'POST', headers: H }); ok(ad.status === 200, '제안 지침 채택');
ad = await fetch(BASE + `/api/reports/${sid}/adopt`, { method: 'POST', headers: H }); ok(ad.status === 409, '중복 채택 거절');
await chat({ message: '지침 반영 확인' });
const last = mockReqs().filter((q) => q.body?.stream).at(-1); ok(JSON.stringify(last.body.system).includes('표는 꼭 필요할 때만 사용한다.'), '채택한 지침이 시스템 프롬프트에 들어감');
rl = await (await fetch(BASE + '/api/reports', { headers: H })).json(); ok(rl.reports[0].status === 'done' && rl.guidelines.length === 1, '채택하면 해결 처리 + 지침 목록');
await fetch(BASE + `/api/guidelines/${rl.guidelines[0].id}`, { method: 'DELETE', headers: H });
await chat({ message: '지침 해제 확인' });
ok(!JSON.stringify(mockReqs().filter((q) => q.body?.stream).at(-1).body.system).includes('표는 꼭 필요할 때만'), '해제하면 프롬프트에서 빠짐');
let st = await fetch(BASE + `/api/reports/${sid}`, { method: 'POST', headers: { ...H, ...J }, body: JSON.stringify({ status: 'bogus' }) }); ok(st.status === 400, '잘못된 상태 거절');

console.log('13) 신고 접수 에이전트·보완 요청');
const fires = () => mockReqs().filter((q) => q.fire);
await new Promise((r) => setTimeout(r, 500));
ok(fires().some((q) => q.body.text.startsWith(`신고 #${sid} (새 신고)`) && q.auth === 'Bearer local-agent-token' && q.beta === 'experimental-cc-routine-2026-04-01'), '신고가 들어오면 접수 에이전트를 바로 깨움(신고 번호만 보냄)');
ok(!fires().some((q) => JSON.stringify(q.body).includes(d.body.slice(0, 10))), '에이전트 호출에 신고 내용은 안 실음');
const TB = { authorization: 'Bearer ' + 't'.repeat(40) };
let one = await fetch(BASE + `/api/reports/${sid}`, { headers: TB }); let oj = await one.json();
ok(one.status === 200 && oj.report.id === sid && oj.report.context?.client === 'UA test' && oj.report.agent_url === 'https://claude.ai/code/session_mock', '에이전트는 신고 전체(첨부 정보 포함)를 읽음 + 세션 주소 기록');
ok((await fetch(BASE + `/api/reports/${sid}`, { headers: H })).status === 200, '신고자 본인도 읽음');
ok((await fetch(BASE + `/api/reports/${sid}`, { headers: { 'x-user-name': encodeURIComponent('다른사람') } })).status === 404, '다른 팀원은 상세(첨부 대화) 못 읽음');
st = await fetch(BASE + `/api/reports/${sid}`, { method: 'POST', headers: { ...TB, ...J }, body: JSON.stringify({ status: 'needinfo', resolution: '어느 화면에서 어떤 파일을 올렸는지 알려 주세요.' }) });
rl = await (await fetch(BASE + '/api/reports', { headers: H })).json();
const rr = rl.reports.find((x) => x.id === sid);
ok(st.status === 200 && rr.status === 'needinfo' && rr.resolution.includes('(AI 담당)'), '원인 못 찾으면 보완 요청 + 이유 피드백');
ok((await fetch(BASE + `/api/reports/${sid}/followup`, { method: 'POST', headers: { 'x-user-name': encodeURIComponent('다른사람'), ...J }, body: JSON.stringify({ text: '끼어들기' }) })).status === 404, '남의 신고는 보완 못 함');
const n0 = fires().length;
st = await fetch(BASE + `/api/reports/${sid}/followup`, { method: 'POST', headers: { ...H, ...J }, body: JSON.stringify({ text: '채팅 화면에서 PDF 올렸을 때입니다' }) });
await new Promise((r) => setTimeout(r, 500));
oj = await (await fetch(BASE + `/api/reports/${sid}`, { headers: H })).json();
ok(st.status === 200 && oj.report.status === 'open' && oj.report.body.includes('[보완') && oj.report.body.includes('PDF 올렸을 때'), '신고자가 보완하면 내용에 덧붙고 다시 접수');
ok(fires().length === n0 + 1 && fires().at(-1).body.text.includes('보완'), '보완하면 에이전트를 다시 깨움');

console.log('12) 중단·다시 생성·수정·개인 지침·1시간 캐시');
const streamReqs = () => mockReqs().filter((q) => q.body?.stream);
let c12 = await chat({ message: '첫 질문입니다' });
const cid = c12.events[0].conversationId;
ok(streamReqs().at(-1).body.cache_control?.ttl === '1h', '1시간 캐시 요청');
let rg = await chat({ conversationId: cid, replace: 'regenerate' });
let g = await (await fetch(`${BASE}/api/conversations/${cid}`, { headers: H })).json();
ok(rg.done && g.messages.length === 2 && g.messages[0].meta.text === '첫 질문입니다', '다시 생성: 같은 질문으로 답만 교체(메시지 2개 유지)');
ok(JSON.stringify(streamReqs().at(-1).body.messages.at(-1).content).includes('첫 질문입니다') && streamReqs().at(-1).body.messages.length === 1, '다시 생성 요청에 이전 답은 빠짐');
let ed = await chat({ conversationId: cid, replace: 'edit', message: '고친 질문입니다' });
g = await (await fetch(`${BASE}/api/conversations/${cid}`, { headers: H })).json();
ok(ed.done && g.messages.length === 2 && g.messages[0].meta.text === '고친 질문입니다', '질문 수정: 마지막 질문을 바꿔 다시 답함');
await chat({ conversationId: cid, message: '두 번째 질문' });
await chat({ conversationId: cid, replace: 'regenerate' });
g = await (await fetch(`${BASE}/api/conversations/${cid}`, { headers: H })).json();
ok(g.messages.length === 4 && g.messages[0].meta.text === '고친 질문입니다' && g.messages[2].meta.text === '두 번째 질문', '여러 턴에서 마지막 턴만 교체');
ok((await chat({ replace: 'regenerate' })).status === 404, '대화 없이 다시 생성은 거절');

let pf = await fetch(BASE + '/api/prefs', { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ instructions: '결론부터 3줄로 답해 줘' }) });
ok(pf.status === 200, '개인 지침 저장');
ok((await (await fetch(BASE + '/api/prefs', { headers: H })).json()).instructions === '결론부터 3줄로 답해 줘', '개인 지침 조회');
await chat({ message: '지침 확인' });
ok(JSON.stringify(streamReqs().at(-1).body.system).includes('결론부터 3줄로 답해 줘'), '개인 지침이 시스템 프롬프트에 들어감');
const other12 = await fetch(BASE + '/api/chat', { method: 'POST', headers: { 'x-user-name': encodeURIComponent('다른사람'), 'content-type': 'application/json' }, body: JSON.stringify({ message: '남의 지침 확인' }) }); await other12.text();
ok(!JSON.stringify(streamReqs().at(-1).body.system).includes('결론부터 3줄로'), '다른 사람에게는 적용 안 됨');
pf = await fetch(BASE + '/api/prefs', { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ instructions: 'x'.repeat(1501) }) }); ok(pf.status === 400, '1500자 초과 거절');
await fetch(BASE + '/api/prefs', { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ instructions: '' }) });

// 중단: 몇 조각 받고 끊으면 서버도 Anthropic 요청을 끊고, 받은 데까지 저장
const ac = new AbortController();
const sres = await fetch(BASE + '/api/chat', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ message: '느린답 부탁' }), signal: ac.signal });
const rd = sres.body.getReader(); let sgot = '', sconv = '';
while (!sgot.includes("조각3")) { const { value } = await rd.read(); sgot += new TextDecoder().decode(value); const m = sgot.match(/"conversationId":"([0-9a-f-]{36})"/); if (m) sconv = m[1]; }
ac.abort();
await new Promise((r) => setTimeout(r, 2500));
ok(mockReqs().some((q) => q.upstreamAborted), '중단하면 서버도 생성을 멈춤(비용 절약)');
g = await (await fetch(`${BASE}/api/conversations/${sconv}`, { headers: H })).json();
const sa = g.messages?.at(-1);
ok(sa?.role === 'assistant' && sa.meta.stop === 'aborted' && sa.content[0].text.includes('조각1') && !sa.content[0].text.includes('조각150'), '중단 전까지 나온 답은 저장');
ok(sa?.meta.cost > 0, '중단해도 쓴 만큼 사용량 기록');

console.log('10) 화면 파일');
const html = await fetch(BASE + '/'); ok(html.status === 200 && (html.headers.get('content-security-policy') || '').includes("script-src 'self'"), '메인 페이지 + CSP 헤더');
const apiH = await fetch(BASE + '/api/members'); ok(apiH.headers.get('x-content-type-options') === 'nosniff' && apiH.headers.get('strict-transport-security'), 'API 응답에도 보안 헤더');
ok((await fetch(BASE + '/vendor/marked.umd.js')).status === 200, '번들된 라이브러리 제공');

console.log(fail ? `\n실패 ${fail}건` : '\n전부 통과');
process.exit(fail ? 1 : 0);
