import { json, type Env, isTester, TEST_USER } from './util';

export const DEFAULT_MEMBERS = ['조용희', '정동현', '최혜준', '김민수'];
export const members = (env: Env) => (env.MEMBERS ? env.MEMBERS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_MEMBERS);

const SESSION_DAYS = 90; // '로그인 유지'를 켰을 때
const SHORT_HOURS = 12; // 켜지 않으면 브라우저를 닫을 때까지(서버에서도 최대 12시간)
const MAX_FAIL = 5;
const LOCK_MIN = 10;
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));

async function pbkdf2(pw: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100_000 }, key, 256));
}
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const sha = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export function cookieOf(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** 요청의 로그인 사용자. 로컬 개발(DEV_ALLOW_ALL)에서만 X-User-Name 을 인정한다. */
export async function currentUser(req: Request, env: Env): Promise<string | null> {
  if (isTester(req, env)) return TEST_USER;
  const list = members(env);
  if (env.DEV_ALLOW_ALL === '1') {
    const h = req.headers.get('x-user-name');
    if (h) { try { return decodeURIComponent(h).slice(0, 20) || null; } catch { return null; } }
  }
  const tok = cookieOf(req, 'sid');
  if (!tok || !/^[0-9a-f]{64}$/.test(tok)) return null;
  const row = await env.DB.prepare('SELECT user, expires_at FROM sessions WHERE token_hash = ?').bind(await sha(tok)).first<{ user: string; expires_at: string }>();
  if (!row || row.expires_at < new Date().toISOString() || !list.includes(row.user)) return null;
  return row.user;
}

export async function listMembers(env: Env): Promise<Response> {
  const set = new Set((await env.DB.prepare('SELECT name FROM users').all<{ name: string }>()).results.map((r) => r.name));
  return json({ members: members(env).map((name) => ({ name, hasPassword: set.has(name) })) });
}

export async function login(req: Request, env: Env): Promise<Response> {
  let b: any; try { b = await req.json(); } catch { return json({ error: '잘못된 요청입니다.' }, 400); }
  const name = String(b.name || ''), pw = String(b.password || ''), remember = b.remember === true;
  if (!members(env).includes(name)) return json({ error: '목록에 없는 이름입니다.' }, 400);
  if (pw.length > 200) return json({ error: '비밀번호가 너무 깁니다.' }, 400);

  const now = new Date().toISOString();
  const f = await env.DB.prepare('SELECT count, locked_until FROM login_fail WHERE user = ?').bind(name).first<{ count: number; locked_until: string | null }>();
  if (f?.locked_until && f.locked_until > now) return json({ error: `비밀번호를 여러 번 틀려 잠겼습니다. ${LOCK_MIN}분 뒤에 다시 시도하세요.` }, 429);

  const u = await env.DB.prepare('SELECT pw_hash, salt FROM users WHERE name = ?').bind(name).first<{ pw_hash: string; salt: string }>();
  if (!u) {
    // 처음 접속: 입력한 값이 이 이름의 비밀번호가 된다
    if (pw.length < 6) return json({ error: '처음이시네요. 비밀번호를 6자 이상으로 정해 주세요.' }, 400);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    // 동시에 두 명이 같은 이름을 처음 설정해도 먼저 저장된 쪽만 남는다
    const r = await env.DB.prepare('INSERT OR IGNORE INTO users (name, pw_hash, salt, created_at) VALUES (?,?,?,?)').bind(name, await pbkdf2(pw, salt), hex(salt), now).run();
    if (!r.meta.changes) return json({ error: '방금 다른 곳에서 비밀번호가 설정되었습니다. 다시 시도하세요.' }, 409);
  } else if (!same(await pbkdf2(pw, unhex(u.salt)), u.pw_hash)) {
    const count = (f?.count || 0) + 1;
    await env.DB.prepare('INSERT INTO login_fail (user, count, locked_until) VALUES (?,?,?) ON CONFLICT(user) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until')
      .bind(name, count >= MAX_FAIL ? 0 : count, count >= MAX_FAIL ? new Date(Date.now() + LOCK_MIN * 60_000).toISOString() : null).run();
    return json({ error: count >= MAX_FAIL ? `비밀번호를 ${MAX_FAIL}번 틀려 ${LOCK_MIN}분간 잠깁니다.` : `비밀번호가 맞지 않습니다. (${count}/${MAX_FAIL})` }, 401);
  }
  await env.DB.prepare('DELETE FROM login_fail WHERE user = ?').bind(name).run();

  const tok = hex(crypto.getRandomValues(new Uint8Array(32)));
  const exp = new Date(Date.now() + (remember ? SESSION_DAYS * 86400_000 : SHORT_HOURS * 3600_000)).toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, user, expires_at, created_at) VALUES (?,?,?,?)').bind(await sha(tok), name, exp, now),
  ]);
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return json({ ok: true, user: name, first: !u }, 200, { 'set-cookie': `sid=${tok}; Path=/; HttpOnly; SameSite=Strict${remember ? `; Max-Age=${SESSION_DAYS * 86400}` : ''}${secure}` });
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const tok = cookieOf(req, 'sid');
  if (tok && /^[0-9a-f]{64}$/.test(tok)) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha(tok)).run();
  return json({ ok: true }, 200, { 'set-cookie': 'sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
}
