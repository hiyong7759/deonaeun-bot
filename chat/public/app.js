(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const store = {
  get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const state = { user: '', models: [], me: null, conv: null, convs: [], busy: false, atts: [], model: '', effort: 'high', search: false, board: { group: '', org: '', q: '', offset: 0, total: 0 } };
const EFFORT_LABEL = { low: '빠르게', medium: '보통', high: '깊게', xhigh: '최대' };

// ── 공통 ──────────────────────────────────────────────────────────────────
const ic = (n, c = '') => `<svg class="i ${c}"><use href="#i-${n}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usd = (n) => (n < 0.01 && n > 0 ? '<$0.01' : '$' + (n || 0).toFixed(n >= 10 ? 1 : 2));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');
const modelLabel = (id) => state.models.find((m) => m.id === id)?.label || id;
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false; t.onclick = () => (t.hidden = true);
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
const headers = (extra = {}) => ({ ...extra });
async function api(path, { method = 'GET', json } = {}) {
  const res = await fetch(path, { method, headers: headers(json ? { 'content-type': 'application/json' } : {}), body: json ? JSON.stringify(json) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  if (res.status === 401 && data?.code === 'login') { relogin(); throw new Error('로그인이 필요합니다.'); }
  if (!res.ok) throw new Error(data?.error || `요청 실패(${res.status})`);
  return data;
}
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { const o = btn.innerHTML; btn.innerHTML = ic('check', 'sm') + (btn.dataset.label ? '복사됨' : ''); setTimeout(() => (btn.innerHTML = o), 1300); }
  } catch { toast('복사하지 못했습니다'); }
}

// ── 마크다운 ──────────────────────────────────────────────────────────────
marked.setOptions({ gfm: true, breaks: false });
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
});
function renderMd(el, text) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text || ''));
  $$('pre', el).forEach((pre) => {
    const code = pre.querySelector('code');
    const lang = ((code?.className || '').match(/language-([\w+#-]+)/) || [])[1] || '';
    const box = document.createElement('div'); box.className = 'code-block';
    const head = document.createElement('div'); head.className = 'code-head';
    head.innerHTML = `<span>${esc(lang || '코드')}</span>`;
    const b = document.createElement('button'); b.type = 'button'; b.dataset.label = '1'; b.innerHTML = ic('copy', 'sm') + '복사';
    b.onclick = () => copyText(code ? code.innerText : pre.innerText, b);
    head.appendChild(b);
    if (code && window.hljs) { try { const l = window.hljs.getLanguage(lang) ? lang : null; code.innerHTML = (l ? window.hljs.highlight(code.textContent, { language: l }) : window.hljs.highlightAuto(code.textContent)).value; } catch {} }
    pre.replaceWith(box); box.append(head, pre);
  });
}

// ── 화면 상태 ─────────────────────────────────────────────────────────────
const isNarrow = () => matchMedia('(max-width: 820px)').matches;
function toggleSide(open) {
  if (isNarrow()) { document.body.classList.toggle('nav-open', open); $('#scrim').hidden = !open; }
  else { document.body.classList.toggle('collapsed', !open); store.set('collapsed', open ? '' : '1'); }
}
function showView(v) {
  $('#view-chat').hidden = v !== 'chat';
  $('#view-board').hidden = v !== 'board';
  $('#view-reports').hidden = v !== 'reports';
  $('#nav-board').classList.toggle('active', v === 'board');
  if (v === 'board') { $('#topic').textContent = '공지 모아보기'; loadBoard(true); }
  else if (v === 'reports') { $('#topic').textContent = '접수된 신고'; loadReports(); }
  else $('#topic').textContent = state.conv ? (state.convs.find((c) => c.id === state.conv)?.title || '') : '';
  if (isNarrow()) toggleSide(false);
}
function setHome(home) { $('#view-chat').classList.toggle('is-home', home); }
function greeting() {
  const h = new Date().getHours();
  const g = h < 5 ? '늦은 시간이네요' : h < 11 ? '좋은 아침이에요' : h < 17 ? '좋은 오후예요' : '좋은 저녁이에요';
  return `${g}, ${state.user}님`;
}

// ── 팝오버 메뉴 ───────────────────────────────────────────────────────────
const MENUS = ['#menu-model', '#menu-user'];
function closeMenus(except) { MENUS.forEach((m) => { if (m !== except) $(m).hidden = true; }); }
function toggleMenu(sel) { const m = $(sel); const was = m.hidden; closeMenus(); m.hidden = !was; }
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu') && !e.target.closest('#btn-plus,#btn-model,#btn-user')) closeMenus();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

function renderModelMenu() {
  const box = $('#model-list'); box.innerHTML = '';
  for (const m of state.models) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'model-item' + (m.id === state.model ? ' on' : '');
    b.innerHTML = `<span class="mt"><div class="mn">${esc(m.label)}</div><div class="md2">${esc(m.desc)}</div></span><span class="ck">${ic('check')}</span>`;
    b.onclick = () => { state.model = m.id; store.set('model', m.id); renderModelMenu(); closeMenus(); };
    box.appendChild(b);
  }
  $('#model-label').textContent = modelLabel(state.model);
}
function renderEffort() {
  const box = $('#effort-list'); box.innerHTML = '';
  for (const e of state.me?.efforts || ['low', 'medium', 'high', 'xhigh']) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = EFFORT_LABEL[e] || e; b.className = e === state.effort ? 'on' : '';
    b.onclick = (ev) => { ev.stopPropagation(); state.effort = e; store.set('effort', e); renderEffort(); };
    box.appendChild(b);
  }
  $('#effort-label').textContent = EFFORT_LABEL[state.effort] || '';
}
function renderSearch() {
  $('#tag-search').classList.toggle('off', !state.search); store.set('search2', state.search ? '1' : '0');
}

// ── 이름·메타·사용량 ──────────────────────────────────────────────────────
let loginWait = null;
function relogin() { if (!$('#dlg-login').open) { state.user = ''; loginFlow().then(() => location.reload()); } }
function loginFlow() {
  if (loginWait) return loginWait;
  loginWait = new Promise(async (resolve) => {
    const dlg = $('#dlg-login'), step1 = $('#lg-1'), step2 = $('#lg-2'), err = $('#lg-err'), pw = $('#lg-pw');
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    let list = state.members || [];
    try { list = (await api('/api/members')).members; } catch {}
    const box = $('#lg-members'); box.innerHTML = ''; let chosen = null;
    const show1 = () => { step1.hidden = false; step2.hidden = true; };
    for (const m of list) {
      const b = document.createElement('button'); b.type = 'button';
      b.innerHTML = `<span class="avatar">${esc([...m.name][0])}</span><span>${esc(m.name)}</span><small>${m.hasPassword ? '비밀번호 입력' : '처음 접속'}</small>`;
      b.onclick = () => {
        chosen = m; step1.hidden = true; step2.hidden = false; err.hidden = true; pw.value = '';
        $('#lg-name').textContent = m.name;
        $('#lg-hint').textContent = m.hasPassword ? '비밀번호를 입력하세요.' : '처음 접속입니다. 앞으로 쓸 비밀번호를 6자 이상으로 정해 주세요. 다음부터는 이 비밀번호로 들어옵니다.';
        pw.autocomplete = m.hasPassword ? 'current-password' : 'new-password'; pw.focus();
      };
      box.appendChild(b);
    }
    $('#lg-back').onclick = show1;
    step2.onsubmit = async (e) => {
      e.preventDefault(); if (!chosen) return;
      $('#lg-ok').disabled = true;
      try {
        const res = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: chosen.name, password: pw.value, remember: $('#lg-remember').checked }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { err.textContent = d.error || `실패(${res.status})`; err.hidden = false; pw.select(); }
        else { dlg.close(); loginWait = null; resolve(d.user); }
      } catch { err.textContent = '연결에 실패했습니다.'; err.hidden = false; }
      $('#lg-ok').disabled = false;
    };
    show1(); if (!dlg.open) dlg.showModal();
  });
  return loginWait;
}
function setUser(name) {
  state.user = name;
  $('#who').textContent = name; $('#avatar').textContent = [...name][0] || '?'; $('#greet').textContent = greeting();
}
async function loadMe() {
  let me = await api('/api/me');
  if (!me.user) { state.members = me.members; setUser(await loginFlow()); me = await api('/api/me'); }
  setUser(me.user); state.me = me; state.models = me.models;
  const want = store.get('model', me.defaultModel);
  state.model = me.models.some((m) => m.id === want) ? want : me.defaultModel;
  const e = store.get('effort', 'high'); state.effort = (me.efforts || []).includes(e) ? e : 'high';
  state.search = store.get('search2', '1') === '1';
  renderModelMenu(); renderEffort(); renderSearch(); renderBadge();
}
function renderBadge() {
  const m = state.me; if (!m) return; const b = $('#usage-badge');
  b.textContent = m.budget ? `이번 달 ${usd(m.spent)} / $${m.budget}` : `이번 달 ${usd(m.spent)}`;
  b.classList.toggle('warn', m.budget > 0 && m.spent >= m.budget * 0.8);
}
async function refreshSpent() { try { const me = await api('/api/me'); state.me.spent = me.spent; renderBadge(); } catch {} }
async function showUsage() {
  const dlg = $('#dlg-usage'), body = $('#usage-body'); body.textContent = '불러오는 중…'; dlg.showModal();
  try {
    const u = await api('/api/usage');
    const rows = (a, k) => a.map((r) => `<tr><td>${esc(k === 'model' ? modelLabel(r.model) : r.user === u.tester?.name ? 'AI 자동 점검' : r.user)}</td><td>${r.n}회</td><td>${usd(r.cost)}</td></tr>`).join('') || '<tr><td colspan="3">기록 없음</td></tr>';
    body.innerHTML = `<div>합계 <b>${usd(u.total)}</b>${u.budget ? ` / $${u.budget}` : ''} <span class="muted">(${esc(u.since.slice(0, 10))} 이후, 추정치)</span></div>
      <h4>사용자별</h4><table class="u">${rows(u.byUser, 'user')}</table>
      ${u.tester ? `<div class="muted">AI 자동 점검: 오늘 ${usd(u.tester.today)} / 하루 한도 $${u.tester.dailyLimit}</div>` : ''}
      <h4>모델별</h4><table class="u">${rows(u.byModel, 'model')}</table>
      <div class="muted">실제 청구액은 Anthropic 콘솔에서 확인하세요.</div>`;
  } catch (e) { body.textContent = e.message; }
}

// ── 대화 목록 ─────────────────────────────────────────────────────────────
async function loadConvs() { const d = await api('/api/conversations'); state.convs = d.conversations; renderConvs(); }
function dayGroup(iso) {
  const d = new Date(iso), n = new Date(); const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  return diff <= 0 ? '오늘' : diff === 1 ? '어제' : diff <= 7 ? '지난 7일' : diff <= 30 ? '지난 30일' : '이전';
}
function renderConvs() {
  const box = $('#conv-list'); box.innerHTML = '';
  const q = $('#conv-q').value.trim().toLowerCase();
  const list = state.convs.filter((c) => !q || c.title.toLowerCase().includes(q));
  if (!list.length) { box.innerHTML = `<div class="conv-empty">${q ? '검색 결과가 없습니다.' : '대화가 아직 없습니다.'}</div>`; return; }
  let last = '';
  for (const c of list) {
    const g = dayGroup(c.updated_at);
    if (g !== last) { const h = document.createElement('div'); h.className = 'conv-group'; h.textContent = g; box.appendChild(h); last = g; }
    const row = document.createElement('div'); row.className = 'conv' + (state.conv === c.id ? ' active' : '');
    row.innerHTML = `<span class="t">${esc(c.title)}</span><button class="x" title="삭제">${ic('trash', 'sm')}</button>`;
    row.onclick = () => openConv(c.id);
    $('.x', row).onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`'${c.title}' 대화를 삭제할까요?`)) return;
      try { await api('/api/conversations/' + c.id, { method: 'DELETE' }); if (state.conv === c.id) newChat(); await loadConvs(); } catch (er) { toast(er.message); }
    };
    box.appendChild(row);
  }
}
function newChat() {
  if (state.busy) return toast('답변이 끝난 뒤에 시작하세요.');
  state.conv = null; $('#thread').innerHTML = ''; setHome(true); longNote(0); $('#greet').textContent = greeting();
  renderConvs(); showView('chat'); $('#input').focus();
}
async function openConv(id) {
  if (state.busy) return toast('답변이 끝난 뒤에 이동하세요.');
  try {
    const d = await api('/api/conversations/' + id);
    state.conv = id; setHome(false); renderConvs(); showView('chat');
    $('#topic').textContent = d.conversation.title;
    const t = $('#thread'); t.innerHTML = '';
    for (const m of d.messages) m.role === 'user' ? addUser(m.meta?.text ?? '', m.meta?.attachments || []) : addAssistantStatic(m.content, m.meta);
    const lastA = d.messages.filter((m) => m.role === 'assistant').at(-1);
    markLast(); longNote(ctxOf(lastA?.meta?.tokens), lastA?.meta?.cost);
    scrollDown(true);
  } catch (e) { toast(e.message); }
}

// ── 메시지 그리기 ─────────────────────────────────────────────────────────
function scrollDown(force) { const b = $('#messages'); if (force || b.scrollHeight - b.scrollTop - b.clientHeight < 180) b.scrollTop = b.scrollHeight; }
const fileCard = (name) => `<span class="file-card"><span class="fi">${ic('file', 'sm')}</span><span class="fn">${esc(name)}</span></span>`;
function addUser(text, atts) {
  setHome(false);
  const d = document.createElement('div'); d.className = 'msg user';
  d.innerHTML = (atts.length ? `<div class="att">${atts.map((a) => fileCard(a.name)).join('')}</div>` : '') + `<div class="bubble">${esc(text)}</div>`
    + `<div class="u-act only-last"><button type="button" class="icon-btn ed" title="질문 수정">${ic('edit')}</button></div>`;
  $('#thread').appendChild(d); scrollDown(true);
  return d;
}
function sourcesOf(blocks) {
  const seen = new Set(), out = [];
  for (const b of blocks || []) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (safeUrl(r.url) && !seen.has(r.url)) { seen.add(r.url); out.push({ title: r.title || r.url, url: r.url }); }
  return out;
}
const queriesOf = (blocks) => (blocks || []).filter((b) => b.type === 'server_tool_use' && b.input?.query).map((b) => b.input.query);
const ctxOf = (t = {}) => (t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0) + (t.cacheWrite1h || 0);
function metaLine(meta) {
  if (!meta) return '';
  const t = meta.tokens || {}; const p = [modelLabel(meta.model)];
  if (meta.fellBack) p.push('다른 모델로 이어서 답함');
  p.push(`입력 ${ctxOf(t).toLocaleString()} · 출력 ${(t.output || 0).toLocaleString()}`);
  if (t.searches) p.push(`검색 ${t.searches}회`);
  p.push('약 ' + usd(meta.cost || 0));
  if (meta.stop === 'max_tokens') p.push('길이 제한으로 잘림');
  if (meta.stop === 'aborted') p.push('중단됨');
  return p.join(' · ');
}
function fillSources(el, blocks) {
  const src = sourcesOf(blocks), qs = queriesOf(blocks); el.innerHTML = '';
  if (!src.length && !qs.length) return;
  const det = document.createElement('details');
  det.innerHTML = `<summary class="src-sum">${ic('globe', 'sm')}${qs.length ? esc(qs.join(' · ')) : '웹 검색'}${src.length ? ` · 출처 ${src.length}건` : ''}${ic('right', 'sm')}</summary>
    <div class="src-list">${src.slice(0, 12).map((s) => `<a class="src" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${ic('link', 'sm')}<span>${esc(s.title)}</span></a>`).join('')}</div>`;
  el.appendChild(det);
}
function buildAssistant() {
  const d = document.createElement('div'); d.className = 'msg assistant';
  d.innerHTML = `${ic('spark', 'avatar-ai')}<div class="col"><div class="status" hidden></div>
    <details class="think" hidden><summary>${ic('right', 'sm')}생각 과정</summary><div class="tb"></div></details>
    <div class="bubble md"></div><div class="sources"></div>
    <div class="act-row" hidden><button type="button" class="icon-btn cp" title="복사">${ic('copy')}</button><button type="button" class="icon-btn rg only-last" title="다시 생성">${ic('retry')}</button><span class="meta"></span></div></div>`;
  $('#thread').appendChild(d);
  const a = { root: d, avatar: $('.avatar-ai', d), status: $('.status', d), think: $('.think', d), tb: $('.tb', d), text: $('.bubble', d), sources: $('.sources', d), act: $('.act-row', d), meta: $('.meta', d), raw: '' };
  $('.cp', d).onclick = (e) => copyText(a.raw, e.currentTarget);
  return a;
}
function addAssistantStatic(blocks, meta) {
  const a = buildAssistant(); a.avatar.classList.remove('busy');
  const think = blocks.filter((b) => b.type === 'thinking' && b.thinking).map((b) => b.thinking).join('\n\n');
  if (think) { a.think.hidden = false; a.tb.textContent = think; }
  a.raw = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  renderMd(a.text, a.raw); fillSources(a.sources, blocks); a.meta.textContent = metaLine(meta); a.act.hidden = false;
}

// ── 보내기(스트리밍) ──────────────────────────────────────────────────────
function refreshSend() {
  const b = $('#btn-send');
  b.classList.toggle('stop', state.busy);
  b.title = state.busy ? '답변 중단' : '전송';
  b.innerHTML = ic(state.busy ? 'stop' : 'send');
  b.disabled = !state.busy && !$('#input').value.trim() && !state.atts.length;
}
function setBusy(b) { state.busy = b; refreshSend(); }
let ctrl = null;
function stopGen() { if (ctrl) ctrl.abort(); }
function markLast() {
  $$('#thread .msg.last').forEach((m) => m.classList.remove('last'));
  $$('#thread .msg.user:not(.failed)').at(-1)?.classList.add('last');
  $$('#thread .msg.assistant:not(.failed)').at(-1)?.classList.add('last');
}
const LONG_CTX = 100_000;
function longNote(ctx, cost) {
  const el = $('#long-note');
  if (!ctx || ctx < LONG_CTX) { el.hidden = true; return; }
  el.innerHTML = `<span class="grow">이 대화는 질문할 때마다 앞 내용 약 ${Math.round(ctx / 10000)}만 토큰을 다시 읽습니다${cost ? `(방금 약 ${usd(cost)})` : ''}. 새 주제라면 새 채팅이 더 빠르고 저렴합니다.</span><button type="button">새 채팅</button>`;
  $('button', el).onclick = newChat; el.hidden = false;
}
const opts = () => ({ model: state.model, effort: state.effort, webSearch: state.search });
const lastAssistantAfter = (u) => { const a = $$('#thread .msg.assistant').at(-1); return a && u && (u.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) ? a : null; };

async function send() {
  if (state.busy) return;
  const input = $('#input'), text = input.value.trim();
  if (state.atts.some((a) => !a.ready)) return toast('파일 올리는 중입니다. 잠시만요.');
  const atts = state.atts.slice(); if (!text && !atts.length) return;
  const u = addUser(text, atts);
  input.value = ''; autosize(); state.atts = []; renderChips();
  const isNew = !state.conv;
  await runStream({
    conversationId: state.conv || undefined, message: text,
    attachments: atts.map((x) => ({ name: x.name, kind: x.kind, text: x.text, fileId: x.fileId })), ...opts(),
  }, u, {
    restore: () => { u.classList.add('failed'); input.value = text; state.atts = atts; renderChips(); autosize(); },
    cancelled: () => { u.remove(); input.value = text; state.atts = atts; renderChips(); autosize(); if (isNew) { state.conv = null; if (!$('#thread .msg')) setHome(true); } },
  });
}
async function regenerate() {
  if (state.busy || !state.conv) return;
  const u = $$('#thread .msg.user:not(.failed)').at(-1);
  lastAssistantAfter(u)?.remove();
  await runStream({ conversationId: state.conv, replace: 'regenerate', ...opts() }, u, { resync: true });
}
function startEdit(m) {
  if (state.busy) return;
  const bub = $('.bubble', m), old = bub.textContent;
  const box = document.createElement('div'); box.className = 'edit-box';
  box.innerHTML = `<textarea rows="3"></textarea><div class="row"><button class="btn" type="button">취소</button><button class="btn primary" type="button">보내기</button></div>`;
  const ta = $('textarea', box); ta.value = old; bub.replaceWith(box); ta.focus();
  const [cancel, ok] = $$('button', box);
  const close = () => box.replaceWith(bub);
  cancel.onclick = close;
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); ok.click(); } });
  ok.onclick = async () => {
    const t = ta.value.trim(); if (!t || state.busy) return;
    bub.textContent = t; close();
    lastAssistantAfter(m)?.remove();
    await runStream({ conversationId: state.conv, replace: 'edit', message: t, ...opts() }, m, { resync: true });
  };
}

async function runStream(body, u, { restore, cancelled, resync } = {}) {
  setBusy(true); markLast();
  const a = buildAssistant(); a.status.hidden = false; a.status.textContent = '생각하는 중…';
  ctrl = new AbortController();
  let raf = 0, finished = false;
  const paint = () => { raf = 0; renderMd(a.text, a.raw); scrollDown(); };
  const fail = (msg) => {
    a.status.hidden = true;
    a.root.querySelector('.col').insertAdjacentHTML('beforeend', `<div class="err">⚠ ${esc(msg)}</div>`);
    if (!a.raw) { a.root.classList.add('failed'); restore?.(); }
  };
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) { let d = null; try { d = await res.json(); } catch {} throw new Error(d?.error || `요청 실패(${res.status})`); }
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!chunk.startsWith('data: ')) continue;
        let ev; try { ev = JSON.parse(chunk.slice(6)); } catch { continue; }
        if (ev.t === 'meta') state.conv = ev.conversationId;
        else if (ev.t === 'think_start') { a.think.hidden = false; a.status.hidden = false; a.status.textContent = '생각하는 중…'; }
        else if (ev.t === 'think') a.tb.textContent += ev.d;
        else if (ev.t === 'status') { a.status.hidden = false; a.status.textContent = ev.d; }
        else if (ev.t === 'text') { a.status.hidden = true; a.raw += ev.d; if (!raf) raf = requestAnimationFrame(paint); }
        else if (ev.t === 'error') fail(ev.d);
        else if (ev.t === 'done') {
          finished = true;
          if (raf) cancelAnimationFrame(raf); paint();
          a.status.hidden = true; fillSources(a.sources, ev.blocks);
          a.meta.textContent = metaLine({ model: ev.model, fellBack: ev.fellBack, tokens: ev.tokens, cost: ev.cost, stop: ev.stop });
          a.act.hidden = false; a.think.open = false;
          $('#topic').textContent = ev.title || $('#topic').textContent;
          longNote(ev.context, ev.cost);
          await loadConvs(); refreshSpent();
        }
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') {
      // 서버도 생성을 멈추고, 나온 부분까지만 저장한다
      a.status.hidden = true;
      if (a.raw) { paint(); a.meta.textContent = '중단됨'; a.act.hidden = false; }
      else { a.root.remove(); if (!resync) cancelled?.(); }
      setTimeout(() => { loadConvs(); refreshSpent(); if (resync && state.conv) openConv(state.conv); }, 1500);
    } else fail(e.message);
  }
  if (raf) { cancelAnimationFrame(raf); paint(); }
  if (!finished && resync && a.root.classList.contains('failed')) setTimeout(() => state.conv && !state.busy && openConv(state.conv), 2500);
  ctrl = null; setBusy(false); markLast(); $('#input').focus();
}

// ── 첨부 ──────────────────────────────────────────────────────────────────
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|js|mjs|ts|tsx|jsx|py|java|kt|sql|log|ya?ml|ini|conf|sh|bat|svg|rtf)$/i;
function renderChips() {
  const box = $('#chips'); box.innerHTML = '';
  for (const a of state.atts) {
    const c = document.createElement('span'); c.className = 'chip' + (a.ready ? '' : ' up');
    c.innerHTML = `<span class="fi" style="color:var(--muted)">${ic('file', 'sm')}</span><span class="fn">${esc(a.name)}${a.ready ? '' : ' · 올리는 중'}</span><button type="button" title="제거">${ic('x', 'sm')}</button>`;
    $('button', c).onclick = () => { state.atts = state.atts.filter((x) => x !== a); renderChips(); };
    box.appendChild(c);
  }
  box.hidden = !state.atts.length; refreshSend();
}
let mammothP;
const loadMammoth = () => (mammothP ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/mammoth.browser.min.js'; s.onload = res; s.onerror = () => rej(new Error('Word 변환기를 불러오지 못했습니다.')); document.head.appendChild(s); }));
async function downscale(file) {
  const bmp = await createImageBitmap(file); const r = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('이미지를 변환하지 못했습니다.'))), 'image/jpeg', 0.86));
}
async function upload(blob, name) {
  const res = await fetch('/api/upload', { method: 'POST', headers: headers({ 'content-type': blob.type, 'x-file-name': encodeURIComponent(name) }), body: blob });
  let d = null; try { d = await res.json(); } catch {}
  if (!res.ok) throw new Error(d?.error || `업로드 실패(${res.status})`);
  return d;
}
// ── 파일 크기·형식 안내 ──
const MB = 1048576;
const fmtMB = (n) => (n / MB).toFixed(n < 10 * MB ? 1 : 0) + 'MB';
const HINT = {
  pdfTooBig: (n) => `PDF가 ${fmtMB(n)}로 30MB를 넘어 올릴 수 없습니다.
· 필요한 페이지만: 인쇄 → "PDF로 저장"에서 페이지 범위를 지정해 따로 저장
· 스캔본이면: PDF 압축(이미지 해상도 150dpi 정도)으로 용량 줄이기
· 내용이 글 위주면: 글만 복사해 붙여넣기(가장 저렴)`,
  pdfBig: (n) => `PDF가 ${fmtMB(n)}입니다. 페이지마다 글과 이미지를 모두 읽어서 페이지가 많으면 비용이 큽니다.
필요한 페이지만 따로 저장해 올리면 더 빠르고 저렴합니다.`,
  textTooBig: (name) => `'${name}'의 글이 10MB를 넘어 올릴 수 없습니다.
· 필요한 부분만 잘라서 올리기
· 여러 파일로 나눠 대화를 나눠 진행하기
· 표·데이터라면 필요한 열·행만 남겨 CSV로 저장하기`,
  textBig: (name, chars) => `'${name}'이(가) 약 ${Math.round(chars / 10000)}만 자입니다. 대화가 이어질 때마다 다시 읽어서 비용이 계속 쌓입니다.
필요한 부분만 남기면 더 정확하고 저렴합니다.`,
  imageTooBig: `이미지를 줄여도 5MB가 넘습니다. 화면 캡처 범위를 줄이거나 JPG로 저장해 다시 올려 주세요.`,
  unsupported: (name) => {
    const ext = (name.match(/\.(\w+)$/) || [])[1]?.toLowerCase() || '';
    const how = { hwp: '한글(HWP)은 "PDF로 저장" 또는 "다른 이름으로 저장 → DOCX"로 바꿔 올려 주세요.', hwpx: '한글(HWPX)은 "PDF로 저장"으로 바꿔 올려 주세요.', xlsx: '엑셀은 필요한 시트를 "CSV로 저장"해 올려 주세요.', xls: '엑셀은 필요한 시트를 "CSV로 저장"해 올려 주세요.', pptx: '파워포인트는 "PDF로 저장"해 올려 주세요.', ppt: '파워포인트는 "PDF로 저장"해 올려 주세요.', doc: '옛 Word(.doc)는 .docx 또는 PDF로 저장해 올려 주세요.', zip: '압축 파일은 풀어서 필요한 파일만 올려 주세요.' }[ext];
    return `'${name}'은(는) 올릴 수 없는 형식입니다.\n${how || '올릴 수 있는 형식: PDF·이미지·Word(.docx)·텍스트(txt·md·csv 등)'}`;
  },
};
const BIG_PDF = 10 * MB, BIG_TEXT_CHARS = 200_000;

// 글은 메시지에 넣지 않고 Anthropic 에 파일로 올린다(대화 저장 한도에 걸리지 않게).
async function uploadText(att, text, name) {
  const blob = new Blob([text], { type: 'text/plain' });
  if (!text.trim()) throw new Error(`'${att.name}'에 글자가 없습니다.`);
  if (blob.size > 10 * MB) throw new Error(HINT.textTooBig(att.name));
  const r = await upload(blob, name); att.kind = 'document'; att.fileId = r.fileId;
  if (text.length > BIG_TEXT_CHARS) toast(HINT.textBig(att.name, text.length), 9000);
}
async function addFiles(files) {
  for (const f of files) {
    if (state.atts.length >= 8) { toast('첨부는 한 번에 8개까지입니다.'); break; }
    const att = { name: f.name || '붙여넣은 이미지', kind: 'text', ready: false };
    const lower = (f.name || '').toLowerCase();
    const isPdf = f.type === 'application/pdf' || /\.pdf$/.test(lower);
    // 올리기 전에 거를 수 있는 것은 바로 안내
    if (isPdf && f.size > 30 * MB) { toast(HINT.pdfTooBig(f.size), 12000); continue; }
    const isText = /\.svg$/.test(lower) || (TEXT_EXT.test(lower) && !f.type.startsWith('image/')) || f.type.startsWith('text/');
    if (!/\.docx$/.test(lower) && !isText && !f.type.startsWith('image/') && !isPdf) { toast(HINT.unsupported(att.name), 10000); continue; }
    state.atts.push(att); renderChips();
    try {
      if (/\.docx$/.test(lower)) {
        await loadMammoth(); const r = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
        if (!r.value.trim()) throw new Error('Word 문서에서 글자를 읽지 못했습니다. 이미지로 된 문서면 PDF로 저장해 올려 주세요.');
        await uploadText(att, r.value, att.name.replace(/\.docx$/i, '') + '.txt');
      } else if (isText) {
        await uploadText(att, await f.text(), att.name);
      } else if (f.type.startsWith('image/')) {
        const small = await downscale(f); // 긴 변 1600px JPG 로 자동 축소
        if (small.size > 5 * MB) throw new Error(HINT.imageTooBig);
        const r = await upload(small, att.name.replace(/\.\w+$/, '') + '.jpg'); att.kind = 'image'; att.fileId = r.fileId;
      } else {
        const r = await upload(new Blob([f], { type: 'application/pdf' }), att.name); att.kind = 'document'; att.fileId = r.fileId;
        if (f.size > BIG_PDF) toast(HINT.pdfBig(f.size), 9000);
      }
      att.ready = true;
    } catch (e) { state.atts = state.atts.filter((x) => x !== att); toast(e.message, 10000); }
    renderChips();
  }
}

// ── 게시판 ────────────────────────────────────────────────────────────────
async function loadBoard(reset) {
  const b = state.board; if (reset) { b.offset = 0; $('#board-list').innerHTML = ''; }
  try {
    const qs = new URLSearchParams({ limit: 30, offset: b.offset }); if (b.group) qs.set('group', b.group); if (b.org) qs.set('org', b.org); if (b.q) qs.set('q', b.q);
    const d = await api('/api/board?' + qs); b.total = d.total; renderFilter(d.facets);
    const list = $('#board-list');
    if (!d.items.length && reset) list.innerHTML = '<div class="empty-note">게시된 자료가 없습니다.</div>';
    for (const it of d.items) {
      const el = document.createElement('div'); el.className = 'item';
      el.innerHTML = `<div class="top"><span class="org">${esc(it.org || '')}</span><span>${esc(it.board || '')}</span><span>${esc(it.date || '')}</span></div>
        <a class="ttl" ${safeUrl(it.url) ? `href="${esc(it.url)}" target="_blank" rel="noopener noreferrer"` : ''}>${esc(it.title)}</a>
        ${it.summary ? `<div class="sum">${esc(it.summary.slice(0, 200))}</div>` : ''}
        <div class="act"><button class="ghost">${ic('chat', 'sm')}이 내용으로 질문하기</button></div>`;
      $('.ghost', el).onclick = () => attachToChat(it);
      list.appendChild(el);
    }
    b.offset += d.items.length; $('#board-more').hidden = b.offset >= b.total;
  } catch (e) { toast(e.message); }
}
function renderFilter(facets) {
  const groups = [...new Set(facets.map((f) => f.grp).filter(Boolean))];
  const box = $('#board-filter'); box.innerHTML = '';
  const mk = (label, on, fn) => { const c = document.createElement('button'); c.className = 'fchip' + (on ? ' on' : ''); c.textContent = label; c.onclick = fn; box.appendChild(c); };
  mk('전체', !state.board.group && !state.board.org, () => { state.board.group = ''; state.board.org = ''; loadBoard(true); });
  for (const g of groups) mk(g, state.board.group === g && !state.board.org, () => { state.board.group = g; state.board.org = ''; loadBoard(true); });
  for (const f of facets.filter((f) => !state.board.group || f.grp === state.board.group)) if (f.org) mk(`${f.org} ${f.n}`, state.board.org === f.org, () => { state.board.org = state.board.org === f.org ? '' : f.org; loadBoard(true); });
}
function attachToChat(it) {
  newChatKeep(); showView('chat');
  $('#input').value = `아래 자료를 검토해서 우리 업무(공공 SI/SM 웹기획·UI/UX)에 영향이 있는지 알려줘.\n\n- 출처: ${it.org || ''}${it.board ? ' ' + it.board : ''}\n- 제목: ${it.title}\n- 날짜: ${it.date || '-'}\n- 링크: ${it.url || '-'}\n${it.summary ? '- 내용: ' + it.summary + '\n' : ''}`;
  autosize(); refreshSend(); $('#input').focus();
}
function newChatKeep() { if (!state.conv) setHome(true); }

async function openPrefs() {
  try { const d = await api('/api/prefs'); $('#prefs-text').value = d.instructions; } catch (e) { return toast(e.message); }
  $('#prefs-count').textContent = `${$('#prefs-text').value.length} / 1500자`;
  $('#dlg-prefs').showModal(); $('#prefs-text').focus();
}

// ── 신고·개선 ─────────────────────────────────────────────────────────────
const CAT = { bug: '오류', quality: '답변 품질', feature: '기능 요청', other: '기타' };
const SEV = { low: '낮음', medium: '보통', high: '높음' };
const ST = { open: '접수', doing: '처리 중', needinfo: '보완 요청', done: '해결', wontfix: '보류' };
const clientInfo = () => `${navigator.userAgent.slice(0, 160)} / 화면 ${innerWidth}x${innerHeight} / 모델 ${modelLabel(state.model)} / 생각 ${state.effort} / 웹검색 ${state.search ? '켬' : '끔'}`;
const rp = { turns: [], draft: null, busy: false };
function rpSay(role, text) {
  const d = document.createElement('div'); d.className = 'rp-msg ' + role; d.textContent = text;
  $('#rp-chat').appendChild(d); $('#rp-chat').scrollTop = 1e9;
}
function rpCard() {
  const d = rp.draft, el = $('#rp-card'); el.hidden = !d; $('#rp-submit').disabled = !d || rp.busy;
  if (!d) return;
  el.innerHTML = `<div class="top"><span class="badge ${d.severity}">${CAT[d.category]} · ${SEV[d.severity]}</span></div><div class="ttl">${esc(d.title)}</div><div class="rp-body">${esc(d.body)}</div>${d.suggestion ? `<div class="rp-sug">제안 규칙: ${esc(d.suggestion)}</div>` : ''}`;
}
function openReport() {
  rp.turns = []; rp.draft = null; rp.busy = false; $('#rp-chat').innerHTML = ''; rpCard();
  rpSay('ai', '어떤 문제가 있었나요? 편하게 말씀해 주시면 신고서로 정리해 드릴게요. 정리된 내용이 마음에 안 들면 "심각도 높음으로", "제목 바꿔줘"처럼 말씀하세요.');
  $('#rp-ctx').checked = !!state.conv; $('#rp-ctx').disabled = !state.conv; $('#rp-text').value = '';
  $('#dlg-report').showModal(); $('#rp-text').focus();
}
async function rpSend() {
  const t = $('#rp-text').value.trim(); if (!t || rp.busy) return;
  $('#rp-text').value = ''; rpSay('user', t); rp.turns.push({ role: 'user', text: t });
  rp.busy = true; $('#rp-send').disabled = true; rpCard();
  const wait = document.createElement('div'); wait.className = 'rp-msg ai muted'; wait.textContent = '정리하는 중…'; $('#rp-chat').appendChild(wait);
  try {
    const d = await api('/api/report/draft', { method: 'POST', json: { messages: rp.turns, draft: rp.draft, includeContext: $('#rp-ctx').checked, conversationId: state.conv, clientInfo: clientInfo() } });
    wait.remove();
    if (d.ask) { rpSay('ai', d.ask); rp.turns.push({ role: 'ai', text: d.ask, ask: true }); }
    else { rp.draft = d.draft; rpSay('ai', d.reply); rp.turns.push({ role: 'ai', text: `(신고서 작성: ${d.draft.title})` }); }
    refreshSpent();
  } catch (e) { wait.remove(); rpSay('ai', '⚠ ' + e.message); }
  rp.busy = false; $('#rp-send').disabled = false; rpCard(); $('#rp-text').focus();
}
async function submitReport() {
  const d = rp.draft; if (!d || rp.busy) return;
  $('#rp-submit').disabled = true;
  try {
    await api('/api/reports', { method: 'POST', json: { ...d, includeContext: $('#rp-ctx').checked, conversationId: state.conv, model: state.model, clientInfo: clientInfo() } });
    $('#dlg-report').close(); toast('신고가 접수되었습니다. 감사합니다.'); refreshReportCount();
    if (!$('#view-reports').hidden) loadReports();
  } catch (e) { toast(e.message, 5000); $('#rp-submit').disabled = false; }
}
async function refreshReportCount() {
  try {
    const d = await api('/api/reports'); const el = $('#rp-count');
    const mine = d.reports.filter((r) => r.status === 'needinfo' && r.user === state.me?.user).length;
    const n = d.reports.filter((r) => r.status === 'open').length + mine;
    el.hidden = !n; el.textContent = n; el.classList.toggle('warn', mine > 0);
    if (mine && !state.rpNoticed) { state.rpNoticed = true; toast(`내 신고 ${mine}건에 AI가 보완을 요청했습니다. 메뉴 > 접수된 신고 보기에서 답해 주세요.`, 6000); }
  } catch {}
}
state.rp = { status: '' };
async function loadReports() {
  try {
    const d = await api('/api/reports' + (state.rp.status ? '?status=' + state.rp.status : ''));
    const f = $('#rp-filter'); f.innerHTML = '';
    for (const [k, v] of [['', '전체'], ...Object.entries(ST)]) {
      const c = document.createElement('button'); c.className = 'fchip' + (state.rp.status === k ? ' on' : ''); c.textContent = v;
      c.onclick = () => { state.rp.status = k; loadReports(); }; f.appendChild(c);
    }
    const box = $('#rp-list'); box.innerHTML = '';
    if (!d.reports.length) box.innerHTML = '<div class="empty-note">신고가 없습니다.</div>';
    for (const r of d.reports) {
      const el = document.createElement('div'); el.className = 'item';
      el.innerHTML = `<div class="top"><span class="badge ${r.status}">${ST[r.status]}</span><span class="badge ${r.severity}">${CAT[r.category]} · ${SEV[r.severity]}</span><span>${esc(r.user)}</span><span>${esc(r.created_at.slice(0, 10))}</span></div>
        <div class="ttl">#${r.id} ${esc(r.title)}</div>
        <details><summary class="muted" style="cursor:pointer;margin-top:6px">내용 보기</summary><div class="rp-body">${esc(r.body)}</div></details>
        ${r.suggestion ? `<div class="rp-sug">제안 규칙: ${esc(r.suggestion)}${r.adopted ? ' <span class="badge done">추가됨</span>' : ''}</div>` : ''}
        ${r.resolution ? `<div class="rp-body${r.status === 'needinfo' ? ' rp-ask' : ''}">${r.status === 'needinfo' ? 'AI가 더 알려 달라고 합니다: ' : '처리: '}${esc(r.resolution)}</div>` : ''}
        ${r.status === 'needinfo' && r.user === state.me?.user ? `<div class="rp-fu"><textarea rows="3" maxlength="2000" placeholder="위 질문에 답해 주세요. 언제·어디서·무엇을 눌렀을 때·어떤 화면/메시지가 나왔는지 적으면 빨리 고칠 수 있습니다."></textarea><button class="btn primary" type="button">보완해서 다시 보내기</button></div>` : ''}
        <div class="rp-act"></div>`;
      const fu = $('.rp-fu', el);
      if (fu) $('button', fu).onclick = async () => {
        const text = $('textarea', fu).value.trim(); if (!text) return;
        try { await api(`/api/reports/${r.id}/followup`, { method: 'POST', json: { text } }); toast('보완 내용을 보냈습니다. AI가 다시 살펴봅니다.'); loadReports(); refreshReportCount(); } catch (e) { toast(e.message); }
      };
      const act = $('.rp-act', el);
      const btn = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; act.appendChild(b); };
      if (r.suggestion && !r.adopted) btn('AI 규칙으로 추가', async () => { try { await api(`/api/reports/${r.id}/adopt`, { method: 'POST' }); toast('AI 규칙으로 추가했습니다. 이후 모든 대화에 적용됩니다.'); loadReports(); refreshReportCount(); } catch (e) { toast(e.message); } });
      for (const [k, v] of Object.entries(ST)) if (k !== r.status) btn(v + '(으)로', async () => {
        const note = k === 'done' || k === 'wontfix' ? prompt('처리 내용을 한 줄로 남기세요. (선택)') : null;
        try { await api('/api/reports/' + r.id, { method: 'POST', json: { status: k, resolution: note || undefined } }); loadReports(); refreshReportCount(); } catch (e) { toast(e.message); }
      });
      box.appendChild(el);
    }
    const g = $('#gl-list'); g.innerHTML = '';
    if (!d.guidelines.length) g.innerHTML = '<div class="empty-note">아직 없습니다.</div>';
    for (const x of d.guidelines) {
      const el = document.createElement('div'); el.className = 'item';
      el.innerHTML = `<div class="rp-body" style="margin:0">${esc(x.text)}</div><div class="top" style="margin-top:6px"><span>신고 #${x.report_id ?? '-'} · ${esc(x.created_by)}</span></div><div class="rp-act"><button>규칙 빼기</button></div>`;
      $('button', el).onclick = async () => { if (!confirm('이 규칙을 빼시겠어요?')) return; try { await api('/api/guidelines/' + x.id, { method: 'DELETE' }); loadReports(); } catch (e) { toast(e.message); } };
      g.appendChild(el);
    }
  } catch (e) { toast(e.message); }
}

// ── 입력창 ────────────────────────────────────────────────────────────────
function autosize() { const t = $('#input'); t.style.height = 'auto'; t.style.height = Math.min(260, t.scrollHeight) + 'px'; }

function bind() {
  $('#btn-new').onclick = newChat;
  $('#nav-board').onclick = () => showView('board');
  $('#btn-collapse').onclick = () => toggleSide(false);
  $('#btn-open').onclick = () => toggleSide(true);
  $('#scrim').onclick = () => toggleSide(false);
  $('#conv-q').addEventListener('input', renderConvs);

  $('#btn-plus').onclick = () => $('#file').click();
  $('#btn-model').onclick = () => toggleMenu('#menu-model');
  $('#btn-user').onclick = () => toggleMenu('#menu-user');
  $('#tag-search').onclick = () => { state.search = !state.search; renderSearch(); };
  $('#mi-usage').onclick = () => { closeMenus(); showUsage(); };
  $('#mi-report').onclick = () => { closeMenus(); openReport(); };
  $('#mi-logout').onclick = async () => { closeMenus(); try { await fetch('/api/logout', { method: 'POST' }); } catch {}
    try { localStorage.clear(); sessionStorage.clear(); } catch {}
    try { for (const k of await caches.keys()) await caches.delete(k); } catch {}
    location.replace('/'); };
  $('#mi-reports').onclick = () => { closeMenus(); showView('reports'); };
  $('#rp-new').onclick = () => openReport();
  $('#rp-cancel').onclick = () => $('#dlg-report').close();
  $('#rp-form').onsubmit = (e) => { e.preventDefault(); rpSend(); };
  $('#rp-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); rpSend(); } });
  $('#rp-submit').onclick = submitReport;

  $('#composer').onsubmit = (e) => { e.preventDefault(); state.busy ? stopGen() : send(); };
  $('#thread').addEventListener('click', (e) => {
    if (e.target.closest('.rg')) regenerate();
    else if (e.target.closest('.ed')) startEdit(e.target.closest('.msg'));
  });
  $('#mi-prefs').onclick = () => { closeMenus(); openPrefs(); };
  $('#prefs-cancel').onclick = () => $('#dlg-prefs').close();
  $('#prefs-text').addEventListener('input', () => { $('#prefs-count').textContent = `${$('#prefs-text').value.length} / 1500자`; });
  $('#prefs-form').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/prefs', { method: 'PUT', json: { instructions: $('#prefs-text').value } }); $('#dlg-prefs').close(); toast('저장했습니다. 다음 질문부터 적용됩니다.'); } catch (er) { toast(er.message); }
  };
  const inp = $('#input');
  inp.addEventListener('input', () => { autosize(); refreshSend(); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); } });
  $('#file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  const comp = $('#composer');
  const main = $('#main'); let dn = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  main.addEventListener('dragenter', (e) => { if (hasFiles(e)) { e.preventDefault(); dn++; comp.classList.add('drag'); } });
  main.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  main.addEventListener('dragleave', () => { if (--dn <= 0) { dn = 0; comp.classList.remove('drag'); } });
  main.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dn = 0; comp.classList.remove('drag'); showView('chat'); addFiles([...e.dataTransfer.files]); });
  inp.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
  let qt; $('#board-q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { state.board.q = e.target.value.trim(); loadBoard(true); }, 300); });
  $('#board-more').onclick = () => loadBoard(false);
  if (store.get('collapsed') && !isNarrow()) document.body.classList.add('collapsed');
}

async function init() {
  bind();
  try { await loadMe(); await loadConvs(); refreshReportCount(); } catch (e) { toast(e.message, 6000); }
  showView('chat'); $('#input').focus();
}
init();
})();
