import { json, type Env } from './util';

interface InItem { key: string; group?: string; org?: string; board?: string; title: string; date?: string | null; url?: string; summary?: string }

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : null);

// 수집 PC 가 올리는 자료. 허용 IP 검사 대신 토큰으로 막는다(수집 PC 는 회사 IP 가 아닐 수 있다).
export async function ingest(req: Request, env: Env): Promise<Response> {
  const token = env.INGEST_TOKEN || '';
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token.length < 24 || !timingSafeEqual(got, token)) return new Response('Not Found', { status: 404 });

  let body: { items?: InItem[] };
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }
  const items = (body.items || []).slice(0, 500);
  const now = new Date().toISOString();
  const stmts = items
    .filter((i) => i && typeof i.key === 'string' && typeof i.title === 'string' && i.title.trim())
    .map((i) =>
      env.DB.prepare(
        `INSERT INTO items (key, grp, org, board, title, date, url, summary, created_at) VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(key) DO UPDATE SET grp=excluded.grp, org=excluded.org, board=excluded.board, title=excluded.title, date=excluded.date, url=excluded.url, summary=COALESCE(excluded.summary, items.summary)`,
      ).bind(clip(i.key, 500), clip(i.group, 40), clip(i.org, 80), clip(i.board, 80), clip(i.title.trim(), 300), clip(i.date ?? '', 10) || null, (/^https?:\/\//i.test(i.url || '') ? clip(i.url, 1000) : null), clip(i.summary, 2000), now),
    );
  for (let k = 0; k < stmts.length; k += 50) await env.DB.batch(stmts.slice(k, k + 50));
  return json({ ok: true, upserted: stmts.length });
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function listItems(url: URL, env: Env): Promise<Response> {
  const grp = url.searchParams.get('group') || '';
  const org = url.searchParams.get('org') || '';
  const q = (url.searchParams.get('q') || '').trim();
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
  const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));

  const where: string[] = [];
  const args: unknown[] = [];
  if (grp) { where.push('grp = ?'); args.push(grp); }
  if (org) { where.push('org = ?'); args.push(org); }
  if (q) {
    where.push("(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR org LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    args.push(like, like, like);
  }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await env.DB.prepare(`SELECT key, grp, org, board, title, date, url, summary FROM items ${w} ORDER BY COALESCE(date,'') DESC, created_at DESC LIMIT ? OFFSET ?`).bind(...args, limit, offset).all();
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM items ${w}`).bind(...args).first<{ n: number }>();
  const facets = await env.DB.prepare('SELECT grp, org, COUNT(*) AS n FROM items GROUP BY grp, org ORDER BY grp, org').all();
  return json({ items: rows.results, total: total?.n || 0, facets: facets.results });
}
