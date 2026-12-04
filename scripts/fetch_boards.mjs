#!/usr/bin/env node
// 공공기관 게시판 수집기.
// RSS 가 없는 공공 사이트를 브라우저로 렌더링해 목록을 읽고, 지난 실행과 비교해 '새 글'만 뽑는다.
// 전자정부 표준 게시판처럼 글 링크가 href="#" + onclick 인 곳도 처리한다.
//
// 사용: node scripts/fetch_boards.mjs [--out data/boards.json] [--state data/seen.json] [--only id,id] [--baseline] [--emit-all]

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright']) {
  try { ({ chromium } = require_(p)); break; } catch {}
}
if (!chromium) { console.error('playwright 없음. npm i 할 것.'); process.exit(1); }

const args = process.argv.slice(2);
const getArg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = getArg('--out', 'data/boards.json');
const STATE = getArg('--state', 'data/seen.json');
const ONLY = (getArg('--only', '') || '').split(',').filter(Boolean);
const BASELINE = args.includes('--baseline');
const EMIT_ALL = args.includes('--emit-all'); // 새 글이 아니어도 지금 목록 전부를 결과에 넣는다(게시판 첫 채우기용)

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const cfg = JSON.parse(fs.readFileSync(new URL('./boards.json', import.meta.url), 'utf8'));
const boards = cfg.boards.filter((b) => !ONLY.length || ONLY.includes(b.id));
const seen = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};

// 브라우저 안에서 도는 추출기.
// 날짜가 들어간 형제 행이 5개 이상 반복되는 컨테이너를 목록으로 보고, 그 행들을 글로 읽는다.
const EXTRACT = (forcedSelector) => {
  const DATE = /(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  const readRow = (row) => {
    const text = clean(row.innerText);
    const a = row.querySelector('a[href], a[onclick]');
    let title = a ? clean(a.innerText) : '';
    if (title.length < 4) {
      // 링크에 제목이 없으면 행 텍스트에서 날짜/숫자 꼬리를 떼고 쓴다
      title = text.replace(DATE, ' ').replace(/\s\d{1,6}\s*$/, '').trim();
    }
    title = title
      .replace(/^(공지|NEW|new|HOT|\d{1,6})\s+/, '')
      .replace(/\s*(첨부파일|파일다운로드 바로가기|압축파일 첨부|새창열림|새 창 열림|다운로드)\s*/g, ' ')
      .replace(new RegExp(DATE.source + '\\s*$'), '')
      .replace(/\s+/g, ' ')
      .trim();
    const dm = text.match(DATE);
    const date = dm ? `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}` : null;
    let url = null, ref = null;
    if (a) {
      const href = a.getAttribute('href') || '';
      if (href && href !== '#' && !href.startsWith('javascript')) { try { url = new URL(href, location.href).href; } catch {} }
      const oc = a.getAttribute('onclick') || '';
      const idm = oc.match(/['"](\d{3,})['"]/);
      if (idm) ref = idm[1];
    }
    return { title, date, url, ref, raw: text.slice(0, 200) };
  };

  const containers = forcedSelector ? [...document.querySelectorAll(forcedSelector)] : [...document.querySelectorAll('tbody, ul, ol')];
  let best = [];
  for (const parent of containers) {
    const kids = [...parent.children];
    if (kids.length < 5 || kids.length > 400) continue;
    const rows = kids.filter((k) => { const t = clean(k.innerText); return t.length > 8 && t.length < 400 && DATE.test(t); });
    if (rows.length < 5) continue;
    const items = rows.map(readRow).filter((it) => it.title.length >= 4);
    const uniq = new Set(items.map((i) => i.title));
    if (uniq.size >= items.length * 0.8 && items.length > best.length) best = items;
  }
  return best;
};

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ locale: 'ko-KR', userAgent: UA, extraHTTPHeaders: { 'Accept-Language': 'ko-KR,ko;q=0.9' } });

const report = [], fresh = [];

for (const b of boards) {
  const page = await ctx.newPage();
  const t0 = Date.now();
  let status = null, items = [], error = null;
  try {
    const res = await page.goto(b.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    status = res ? res.status() : null;
    await page.waitForTimeout(2500);
    items = await page.evaluate(EXTRACT, b.selector || null);
  } catch (e) { error = String(e.message || e).slice(0, 90); }
  await page.close();

  // 글 하나의 고유키: 상세 URL > onclick ID > 제목+날짜 해시
  const keyOf = (it) => it.url || (it.ref ? `${b.id}#${it.ref}` : `${b.id}#` + crypto.createHash('sha1').update(it.title + '|' + (it.date || '')).digest('hex').slice(0, 12));
  const prev = new Set(seen[b.id] || []);
  const firstRun = !seen[b.id];
  const added = items.filter((it) => !prev.has(keyOf(it)));
  const out = (it) => ({ key: keyOf(it), title: it.title, date: it.date, url: it.url || b.url, group: b.group, org: b.org, board: b.title });
  if (EMIT_ALL) for (const it of items) fresh.push(out(it));
  else if (!firstRun && !BASELINE) for (const it of added) fresh.push(out(it));
  seen[b.id] = items.map(keyOf).slice(0, 300);

  report.push({ id: b.id, org: b.org, board: b.title, status, 수집: items.length, 신규: firstRun || BASELINE ? '(기준선)' : added.length, ms: Date.now() - t0, error });
}

await browser.close();

for (const f of [OUT, STATE]) fs.mkdirSync(path.dirname(f), { recursive: true });
fs.writeFileSync(STATE, JSON.stringify(seen, null, 2));
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), report, items: fresh }, null, 2));

console.table(report);
console.log(`\n새 글 ${fresh.length}건 -> ${OUT}`);
