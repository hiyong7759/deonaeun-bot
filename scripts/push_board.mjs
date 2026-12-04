#!/usr/bin/env node
// 수집 결과를 채팅 사이트의 '정보 게시판'으로 올린다.
// 사용: node scripts/push_board.mjs [--boards data/boards.json] [--rss data/items.json]
// 필요한 값(환경변수 또는 저장소 루트의 .env): BOARD_URL, INGEST_TOKEN

import fs from 'node:fs';

const args = process.argv.slice(2);
const getArg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };

// .env 를 아주 단순하게 읽는다(이미 있는 환경변수가 우선)
if (fs.existsSync('.env')) {
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const { BOARD_URL, INGEST_TOKEN } = process.env;
if (!BOARD_URL || !INGEST_TOKEN) { console.error('BOARD_URL 과 INGEST_TOKEN 이 필요하다(.env 에 두거나 환경변수로).'); process.exit(1); }

const items = [];
const boardsFile = getArg('--boards', 'data/boards.json');
if (fs.existsSync(boardsFile)) {
  for (const it of JSON.parse(fs.readFileSync(boardsFile, 'utf8')).items) {
    items.push({ key: it.key, group: it.group, org: it.org, board: it.board, title: it.title, date: it.date, url: it.url });
  }
}
const rssFile = getArg('--rss', '');
if (rssFile && fs.existsSync(rssFile)) {
  for (const it of JSON.parse(fs.readFileSync(rssFile, 'utf8')).items) {
    items.push({ key: it.link, group: '기술동향', org: it.source, board: it.tag, title: it.title, date: (it.date || '').slice(0, 10), url: it.link, summary: it.summary });
  }
}
if (!items.length) { console.log('올릴 항목이 없다.'); process.exit(0); }

let sent = 0;
for (let i = 0; i < items.length; i += 200) {
  const res = await fetch(BOARD_URL.replace(/\/$/, '') + '/api/ingest', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + INGEST_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ items: items.slice(i, i + 200) }),
  });
  if (!res.ok) { console.error(`올리기 실패 (${res.status})`); process.exit(1); }
  sent += (await res.json()).upserted || 0;
}
console.log(`게시판에 ${sent}건 올렸다.`);
