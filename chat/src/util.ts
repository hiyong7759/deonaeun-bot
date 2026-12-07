export interface Env {
  DB: D1Database;
  ANTHROPIC_API_KEY: string;
  ANTHROPIC_BASE_URL?: string; // 테스트용 모의 서버 주소
  ALLOWED_IPS?: string;
  INGEST_TOKEN?: string;
  DEV_ALLOW_ALL?: string; // 로컬 개발 전용. 배포 설정에는 넣지 않는다.
  DEFAULT_MODEL?: string;
  ENABLED_MODELS?: string;
  MONTHLY_BUDGET_USD?: string;
  BUDGET_RESET_DAY?: string;
  DAILY_USER_LIMIT_USD?: string;
  SYSTEM_PROMPT?: string;
  MEMBERS?: string; // 쉼표로 구분한 팀원 이름
  AGENT_FIRE_URL?: string; // 신고 접수 에이전트(Claude Code 예약 작업) /fire 주소
  AGENT_FIRE_TOKEN?: string; // 그 작업의 API 트리거 토큰
  TEST_TOKEN?: string; // 자동 점검용. Authorization: Bearer <값> 이면 허용 IP 밖에서도 '테스트봇'으로 접속
}

/** 자동 점검 계정. 팀원 목록에 나오지 않고, 하루 $1 까지만 쓴다. */
export const TEST_USER = '테스트봇';
export const TEST_DAILY_USD = 1;
export function isTester(req: Request, env: Env): boolean {
  const want = env.TEST_TOKEN || '';
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (want.length < 32 || got.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

// ── 허용 IP ───────────────────────────────────────────────────────────────
function v4ToInt(ip: string): number | null {
  const p = ip.split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const s of p) {
    if (!/^\d{1,3}$/.test(s) || +s > 255) return null;
    n = n * 256 + +s;
  }
  return n;
}

function v6ToBig(ip: string): bigint | null {
  if (!/^[0-9a-f:]+$/.test(ip) || ip.split('::').length > 2) return null;
  const [h, t] = ip.split('::');
  const a = h ? h.split(':') : [], b = t ? t.split(':') : [];
  const fill = ip.includes('::') ? 8 - a.length - b.length : 0;
  if (ip.includes('::') && fill < 1) return null;
  const parts = [...a, ...Array(fill).fill('0'), ...b];
  if (parts.length !== 8) return null;
  let n = 0n;
  for (const g of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    n = (n << 16n) | BigInt(parseInt(g, 16));
  }
  return n;
}

export function ipAllowed(ip: string | null, list: string | undefined): boolean {
  if (!ip || !list) return false; // 목록이 비면 아무도 못 들어온다(닫힌 상태가 기본)
  const want = ip.trim().toLowerCase();
  for (const raw of list.split(/[,\s]+/).filter(Boolean)) {
    const entry = raw.toLowerCase();
    if (entry === want) return true;
    const m = entry.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/);
    if (m) {
      const base = v4ToInt(m[1]), cur = v4ToInt(want), bits = +m[2];
      if (base === null || cur === null || bits > 32) continue;
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      if (((base & mask) >>> 0) === ((cur & mask) >>> 0)) return true;
    }
    const m6 = entry.match(/^([0-9a-f:]+)\/(\d{1,3})$/);
    if (m6 && entry.includes(':')) {
      const base = v6ToBig(m6[1]), cur = v6ToBig(want), bits = +m6[2];
      if (base === null || cur === null || bits < 1 || bits > 128) continue;
      const sh = BigInt(128 - bits);
      if (base >> sh === cur >> sh) return true;
    }
  }
  return false;
}

// ── 예산 기간(한국시간 기준) ─────────────────────────────────────────────
const KST = 9 * 3600_000;

export function budgetWindowStart(resetDay: number, now = new Date()): string {
  const day = Math.min(28, Math.max(1, resetDay || 1));
  const k = new Date(now.getTime() + KST);
  let y = k.getUTCFullYear(), mo = k.getUTCMonth();
  if (k.getUTCDate() < day) { mo -= 1; if (mo < 0) { mo = 11; y -= 1; } }
  return new Date(Date.UTC(y, mo, day) - KST).toISOString();
}

export function kstDayStart(now = new Date()): string {
  const k = new Date(now.getTime() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST).toISOString();
}

export function kstDateString(now = new Date()): string {
  return new Date(now.getTime() + KST).toISOString().slice(0, 10);
}

export function cleanUser(v: string | null): string | null {
  if (!v) return null;
  let s = v;
  try { s = decodeURIComponent(v); } catch {}
  s = s.replace(/[\u0000-\u001f\u007f<>"'`\\]/g, '').trim().slice(0, 20);
  return s || null;
}
