(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const store = {
  get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const state = { user: '', models: [], me: null, conv: null, convs: [], busy: false, atts: [], board: { group: '', org: '', q: '', offset: 0, total: 0 } };

// ── 공통 ──────────────────────────────────────────────────────────────────
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function headers(extra = {}) { return { 'X-User-Name': encodeURIComponent(state.user), ...extra }; }
async function api(path, { method = 'GET', json } = {}) {
  const res = await fetch(path, { method, headers: headers(json ? { 'content-type': 'application/json' } : {}), body: json ? JSON.stringify(json) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data?.error || `요청 실패(${res.status})`);
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const usd = (n) => (n < 0.01 && n > 0 ? '<$0.01' : '$' + (n || 0).toFixed(n >= 10 ? 1 : 2));
const modelLabel = (id) => state.models.find((m) => m.id === id)?.label || id;

// ── 마크다운 ──────────────────────────────────────────────────────────────
marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'A') { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
});
function renderMd(el, text) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text || ''));
  $$('pre', el).forEach((pre) => {
    if ($('.copy', pre)) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'copy'; b.textContent = '복사';
    b.onclick = async () => { try { await navigator.clipboard.writeText(pre.querySelector('code')?.innerText ?? pre.innerText); b.textContent = '복사됨'; setTimeout(() => (b.textContent = '복사'), 1200); } catch { toast('복사하지 못했습니다'); } };
    pre.appendChild(b);
  });
}

// ── 화면 전환 ─────────────────────────────────────────────────────────────
function showView(v) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === v));
  $('#view-chat').hidden = v !== 'chat';
  $('#view-board').hidden = v !== 'board';
  $('#conv-list').hidden = v !== 'chat';
  if (v === 'board') loadBoard(true);
  $('#side').classList.remove('open');
}

// ── 이름 ──────────────────────────────────────────────────────────────────
function askName() {
  return new Promise((resolve) => {
    const dlg = $('#dlg-name'), inp = $('#name-input');
    inp.value = state.user;
    dlg.addEventListener('close', function once() {
      dlg.removeEventListener('close', once);
      const v = inp.value.trim().slice(0, 20);
      if (!v) return resolve(askName());
      resolve(v);
    });
    dlg.showModal(); inp.focus();
  });
}
async function setUser(name) {
  state.user = name; store.set('name', name); $('#who').textContent = name;
}

// ── 메타·사용량 ───────────────────────────────────────────────────────────
async function loadMe() {
  const me = await api('/api/me'); state.me = me; state.models = me.models;
  const sel = $('#sel-model');
  const want = store.get('model', me.defaultModel);
  sel.innerHTML = me.models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)} — ${esc(m.desc)}</option>`).join('');
  sel.value = me.models.some((m) => m.id === want) ? want : me.defaultModel;
  renderBadge();
}
function renderBadge() {
  const m = state.me; if (!m) return;
  const b = $('#usage-badge');
  b.textContent = m.budget ? `이번 기간 ${usd(m.spent)} / $${m.budget}` : `이번 기간 ${usd(m.spent)}`;
  b.classList.toggle('warn', m.budget > 0 && m.spent >= m.budget * 0.8);
}
async function refreshSpent() { try { const me = await api('/api/me'); state.me.spent = me.spent; renderBadge(); } catch {} }

async function showUsage() {
  const dlg = $('#dlg-usage'), body = $('#usage-body'); body.textContent = '불러오는 중…'; dlg.showModal();
  try {
    const u = await api('/api/usage');
    const rows = (a, k) => a.map((r) => `<tr><td>${esc(k === 'model' ? modelLabel(r.model) : r.user)}</td><td>${r.n}회</td><td>${usd(r.cost)}</td></tr>`).join('') || '<tr><td colspan="3">기록 없음</td></tr>';
    body.innerHTML = `<div>합계 <b>${usd(u.total)}</b>${u.budget ? ` / $${u.budget}` : ''} <span class="muted">(${esc(u.since.slice(0, 10))} 이후, 추정치)</span></div>
      <h4>사용자별</h4><table class="u">${rows(u.byUser, 'user')}</table>
      <h4>모델별</h4><table class="u">${rows(u.byModel, 'model')}</table>
      <div class="muted">실제 청구액은 Anthropic 콘솔에서 확인하세요.</div>`;
  } catch (e) { body.textContent = e.message; }
}

// ── 대화 목록 ─────────────────────────────────────────────────────────────
async function loadConvs() {
  const d = await api('/api/conversations'); state.convs = d.conversations; renderConvs();
}
function renderConvs() {
  const box = $('#conv-list'); box.innerHTML = '';
  if (!state.convs.length) { box.innerHTML = '<div class="muted" style="padding:10px">대화가 아직 없습니다.</div>'; return; }
  for (const c of state.convs) {
    const row = document.createElement('div'); row.className = 'conv' + (state.conv === c.id ? ' active' : '');
    row.innerHTML = `<span class="t">${esc(c.title)}</span><button class="x" title="삭제">✕</button>`;
    row.onclick = () => { openConv(c.id); $('#side').classList.remove('open'); };
    $('.x', row).onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`'${c.title}' 대화를 삭제할까요?`)) return;
      try { await api('/api/conversations/' + c.id, { method: 'DELETE' }); if (state.conv === c.id) newChat(); await loadConvs(); } catch (er) { toast(er.message); }
    };
    box.appendChild(row);
  }
}
function newChat() {
  state.conv = null; $('#messages').innerHTML = ''; $('#empty').hidden = false; renderConvs(); showView('chat'); $('#input').focus();
}
async function openConv(id) {
  if (state.busy) return toast('답변이 끝난 뒤에 이동하세요.');
  try {
    const d = await api('/api/conversations/' + id);
    state.conv = id; renderConvs(); showView('chat');
    const box = $('#messages'); box.innerHTML = ''; $('#empty').hidden = true;
    for (const m of d.messages) {
      if (m.role === 'user') addUser(m.meta?.text ?? '', m.meta?.attachments || []);
      else addAssistantStatic(m.content, m.meta);
    }
    scrollDown(true);
  } catch (e) { toast(e.message); }
}

// ── 메시지 그리기 ─────────────────────────────────────────────────────────
function scrollDown(force) {
  const b = $('#messages'); if (force || b.scrollHeight - b.scrollTop - b.clientHeight < 160) b.scrollTop = b.scrollHeight;
}
function addUser(text, atts) {
  $('#empty').hidden = true;
  const d = document.createElement('div'); d.className = 'msg user';
  d.innerHTML = (atts.length ? `<div class="att">${atts.map((a) => `<span class="pill">📎 ${esc(a.name)}</span>`).join('')}</div>` : '') + `<div class="bubble">${esc(text)}</div>`;
  $('#messages').appendChild(d); scrollDown(true);
}
function sourcesOf(blocks) {
  const seen = new Set(), out = [];
  for (const b of blocks || []) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (r.url && !seen.has(r.url)) { seen.add(r.url); out.push({ title: r.title || r.url, url: r.url }); }
  return out;
}
function queriesOf(blocks) { return (blocks || []).filter((b) => b.type === 'server_tool_use' && b.input?.query).map((b) => b.input.query); }
function metaLine(meta) {
  if (!meta) return '';
  const t = meta.tokens || {};
  const parts = [modelLabel(meta.model)];
  if (meta.fellBack) parts.push('다른 모델로 이어서 답함');
  parts.push(`입력 ${((t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0)).toLocaleString()} · 출력 ${(t.output || 0).toLocaleString()}`);
  if (t.searches) parts.push(`검색 ${t.searches}회`);
  parts.push('약 ' + usd(meta.cost || 0));
  if (meta.stop === 'max_tokens') parts.push('길이 제한으로 잘림');
  return parts.join(' · ');
}
function fillSources(el, blocks) {
  const src = sourcesOf(blocks), qs = queriesOf(blocks);
  el.innerHTML = '';
  if (qs.length) el.insertAdjacentHTML('beforeend', `<div class="muted">🔎 ${qs.map(esc).join(' · ')}</div>`);
  if (src.length) el.insertAdjacentHTML('beforeend', `<div class="muted" style="margin-top:4px">출처</div>` + src.slice(0, 12).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>`).join(''));
}
function buildAssistant() {
  const d = document.createElement('div'); d.className = 'msg assistant';
  d.innerHTML = '<div class="status" hidden></div><details class="think" hidden><summary>생각 과정</summary><div class="tb"></div></details><div class="bubble md"></div><div class="sources"></div><div class="meta"></div>';
  $('#messages').appendChild(d);
  return { root: d, status: $('.status', d), think: $('.think', d), tb: $('.tb', d), text: $('.bubble', d), sources: $('.sources', d), meta: $('.meta', d) };
}
function addAssistantStatic(blocks, meta) {
  const a = buildAssistant();
  const think = blocks.filter((b) => b.type === 'thinking' && b.thinking).map((b) => b.thinking).join('\n\n');
  if (think) { a.think.hidden = false; a.tb.textContent = think; }
  renderMd(a.text, blocks.filter((b) => b.type === 'text').map((b) => b.text).join(''));
  fillSources(a.sources, blocks);
  a.meta.textContent = metaLine(meta);
}

// ── 보내기(스트리밍) ──────────────────────────────────────────────────────
function setBusy(b) { state.busy = b; $('#btn-send').disabled = b; $('#btn-send').textContent = b ? '답변 중…' : '전송'; }

async function send() {
  if (state.busy) return;
  const input = $('#input'), text = input.value.trim();
  if (state.atts.some((a) => !a.ready)) return toast('파일 올리는 중입니다. 잠시만요.');
  const atts = state.atts.slice();
  if (!text && !atts.length) return;

  setBusy(true);
  addUser(text, atts);
  const saved = { text, atts };
  input.value = ''; autosize(); state.atts = []; renderChips();
  const a = buildAssistant(); a.status.hidden = false; a.status.textContent = '생각하는 중…';

  const body = {
    conversationId: state.conv || undefined, message: text,
    attachments: atts.map((x) => ({ name: x.name, kind: x.kind, text: x.text, fileId: x.fileId })),
    model: $('#sel-model').value, effort: $('#sel-effort').value, webSearch: $('#chk-search').checked,
  };
  store.set('model', body.model); store.set('effort', body.effort); store.set('search', body.webSearch ? '1' : '');

  let full = '', raf = 0;
  const paint = () => { raf = 0; renderMd(a.text, full); scrollDown(); };
  const fail = (msg) => {
    a.status.hidden = true;
    a.root.insertAdjacentHTML('beforeend', `<div class="err">⚠ ${esc(msg)}</div>`);
    if (!full) { input.value = saved.text; state.atts = saved.atts; renderChips(); autosize(); }
  };
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(body) });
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
        else if (ev.t === 'think_start') { a.think.hidden = false; a.status.textContent = '생각하는 중…'; }
        else if (ev.t === 'think') { a.tb.textContent += ev.d; }
        else if (ev.t === 'status') { a.status.hidden = false; a.status.textContent = ev.d; }
        else if (ev.t === 'text') { a.status.hidden = true; full += ev.d; if (!raf) raf = requestAnimationFrame(paint); }
        else if (ev.t === 'error') fail(ev.d);
        else if (ev.t === 'done') {
          if (raf) cancelAnimationFrame(raf); paint();
          a.status.hidden = true; fillSources(a.sources, ev.blocks);
          a.meta.textContent = metaLine({ model: ev.model, fellBack: ev.fellBack, tokens: ev.tokens, cost: ev.cost, stop: ev.stop });
          a.think.open = false;
          await loadConvs(); refreshSpent();
        }
      }
    }
  } catch (e) { fail(e.message); }
  if (raf) { cancelAnimationFrame(raf); paint(); }
  setBusy(false);
  input.focus();
}

// ── 첨부 ──────────────────────────────────────────────────────────────────
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|css|js|mjs|ts|tsx|jsx|py|java|kt|sql|log|ya?ml|ini|conf|sh|bat|svg|rtf)$/i;
function renderChips() {
  const box = $('#chips'); box.innerHTML = '';
  for (const a of state.atts) {
    const c = document.createElement('span'); c.className = 'chip' + (a.ready ? '' : ' up');
    c.innerHTML = `📎 ${esc(a.name)}${a.ready ? '' : ' (올리는 중…)'} <button type="button" title="제거">✕</button>`;
    $('button', c).onclick = () => { state.atts = state.atts.filter((x) => x !== a); renderChips(); };
    box.appendChild(c);
  }
}
let mammothP;
function loadMammoth() {
  return (mammothP ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/mammoth.browser.min.js'; s.onload = res; s.onerror = () => rej(new Error('Word 변환기를 불러오지 못했습니다.')); document.head.appendChild(s); }));
}
async function downscale(file) {
  const bmp = await createImageBitmap(file); const max = 1600; const r = Math.min(1, max / Math.max(bmp.width, bmp.height));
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
async function addFiles(files) {
  for (const f of files) {
    if (state.atts.length >= 8) { toast('첨부는 8개까지입니다.'); break; }
    const att = { name: f.name || '붙여넣은 이미지', kind: 'text', ready: false };
    state.atts.push(att); renderChips();
    try {
      const lower = (f.name || '').toLowerCase();
      if (/\.docx$/.test(lower)) {
        await loadMammoth(); const r = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
        att.kind = 'text'; att.text = r.value;
        if (!att.text.trim()) throw new Error('Word 문서에서 글자를 읽지 못했습니다.');
      } else if (/\.svg$/.test(lower) || (TEXT_EXT.test(lower) && !f.type.startsWith('image/')) || f.type.startsWith('text/')) {
        att.kind = 'text'; att.text = await f.text();
      } else if (f.type.startsWith('image/')) {
        const blob = await downscale(f); const r = await upload(blob, att.name.replace(/\.\w+$/, '') + '.jpg');
        att.kind = 'image'; att.fileId = r.fileId;
      } else if (f.type === 'application/pdf' || /\.pdf$/.test(lower)) {
        if (f.size > 30 * 1048576) throw new Error('PDF 는 30MB 까지입니다.');
        const r = await upload(new Blob([f], { type: 'application/pdf' }), att.name); att.kind = 'document'; att.fileId = r.fileId;
      } else throw new Error(`'${att.name}' 은(는) 지원하지 않는 형식입니다. (PDF·이미지·Word(.docx)·텍스트)`);
      att.ready = true;
    } catch (e) { state.atts = state.atts.filter((x) => x !== att); toast(e.message, 5000); }
    renderChips();
  }
}

// ── 게시판 ────────────────────────────────────────────────────────────────
async function loadBoard(reset) {
  const b = state.board; if (reset) { b.offset = 0; $('#board-list').innerHTML = ''; }
  try {
    const qs = new URLSearchParams({ limit: 30, offset: b.offset }); if (b.group) qs.set('group', b.group); if (b.org) qs.set('org', b.org); if (b.q) qs.set('q', b.q);
    const d = await api('/api/board?' + qs); b.total = d.total;
    renderFilter(d.facets);
    const list = $('#board-list');
    if (!d.items.length && reset) list.innerHTML = '<div class="muted" style="padding:20px 0">게시된 자료가 없습니다.</div>';
    for (const it of d.items) {
      const el = document.createElement('div'); el.className = 'item';
      el.innerHTML = `<div class="top"><span>${esc(it.date || '')}</span><span>${esc(it.org || '')}${it.board ? ' · ' + esc(it.board) : ''}</span></div>
        <a class="ttl" ${it.url ? `href="${esc(it.url)}" target="_blank" rel="noopener noreferrer"` : ''}>${esc(it.title)}</a>
        ${it.summary ? `<div class="sum">${esc(it.summary.slice(0, 200))}</div>` : ''}
        <div class="act"><button class="link">💬 채팅에 붙이기</button></div>`;
      $('.link', el).onclick = () => attachToChat(it);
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
  const orgs = facets.filter((f) => !state.board.group || f.grp === state.board.group);
  for (const f of orgs) if (f.org) mk(`${f.org} ${f.n}`, state.board.org === f.org, () => { state.board.org = state.board.org === f.org ? '' : f.org; loadBoard(true); });
}
function attachToChat(it) {
  showView('chat');
  $('#input').value = `아래 자료를 검토해서 우리 업무(공공 SI/SM 웹기획·UI/UX)에 영향이 있는지 알려줘.\n\n- 출처: ${it.org || ''}${it.board ? ' ' + it.board : ''}\n- 제목: ${it.title}\n- 날짜: ${it.date || '-'}\n- 링크: ${it.url || '-'}\n${it.summary ? '- 내용: ' + it.summary + '\n' : ''}`;
  autosize(); $('#input').focus();
}

// ── 입력창 ────────────────────────────────────────────────────────────────
function autosize() { const t = $('#input'); t.style.height = 'auto'; t.style.height = Math.min(240, t.scrollHeight) + 'px'; }

function bind() {
  $('#btn-new').onclick = newChat;
  $$('.tab').forEach((t) => (t.onclick = () => showView(t.dataset.view)));
  $('#btn-menu').onclick = () => $('#side').classList.toggle('open');
  $('#btn-usage').onclick = showUsage;
  $('#btn-rename').onclick = async () => { await setUser(await askName()); await loadConvs(); newChat(); };
  $('#composer').onsubmit = (e) => { e.preventDefault(); send(); };
  const inp = $('#input');
  inp.addEventListener('input', autosize);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); } });
  $('#btn-attach').onclick = () => $('#file').click();
  $('#file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  const comp = $('#composer');
  ['dragenter', 'dragover'].forEach((n) => comp.addEventListener(n, (e) => { e.preventDefault(); comp.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((n) => comp.addEventListener(n, (e) => { e.preventDefault(); comp.classList.remove('drag'); }));
  comp.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
  inp.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
  let qt; $('#board-q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { state.board.q = e.target.value.trim(); loadBoard(true); }, 300); });
  $('#board-more').onclick = () => loadBoard(false);
  $('#sel-effort').value = store.get('effort', 'high'); $('#chk-search').checked = !!store.get('search');
}

async function init() {
  bind();
  state.user = store.get('name');
  if (!state.user) state.user = await askName();
  await setUser(state.user);
  try { await loadMe(); await loadConvs(); } catch (e) { toast(e.message, 6000); }
  $('#input').focus();
}
init();
})();
