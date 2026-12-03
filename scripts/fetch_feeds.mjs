#!/usr/bin/env node
// RSS/Atom 수집기. 의존성 없음.
// 사용: node scripts/fetch_feeds.mjs [--days 7] [--out data/items.json]

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DAYS = Number(getArg('--days', 7));
const OUT = getArg('--out', 'data/items.json');
const UA = 'Mozilla/5.0 (compatible; deonaeun-bot/0.1; feed reader)';

const sources = JSON.parse(fs.readFileSync(new URL('./sources.json', import.meta.url), 'utf8')).sources;

const strip = (s = '') => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/\s+/g, ' ')
  .trim();

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? strip(m[1]) : '';
};

function parseEntries(xml) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  return blocks.map((b) => {
    let link = tag(b, 'link');
    if (!link) {
      const m = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (m) link = m[1];
    }
    const date = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date');
    const body = tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content');
    return {
      title: tag(b, 'title'),
      link,
      date: date ? new Date(date).toISOString() : null,
      summary: body.slice(0, 600),
    };
  });
}

async function fetchFeed(src) {
  try {
    const res = await fetch(src.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, redirect: 'follow' });
    if (!res.ok) return { src, error: `HTTP ${res.status}`, items: [] };
    const xml = await res.text();
    return { src, error: null, items: parseEntries(xml) };
  } catch (e) {
    return { src, error: String(e.message || e), items: [] };
  }
}

const cutoff = Date.now() - DAYS * 86400000;
const results = await Promise.all(sources.map(fetchFeed));

const items = [];
const report = [];
for (const r of results) {
  const fresh = r.items.filter((it) => it.link && (!it.date || Date.parse(it.date) >= cutoff));
  report.push({ source: r.src.name, parsed: r.items.length, fresh: fresh.length, error: r.error });
  for (const it of fresh) items.push({ ...it, source: r.src.name, sourceId: r.src.id, tag: r.src.tag });
}

items.sort((a, b) => (Date.parse(b.date || 0) || 0) - (Date.parse(a.date || 0) || 0));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), days: DAYS, report, items }, null, 2));

console.table(report);
console.log(`\n최근 ${DAYS}일 항목 ${items.length}건 -> ${OUT}`);
