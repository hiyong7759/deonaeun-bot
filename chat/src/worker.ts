import { ASSETS } from './assets.generated';
import { getPrefs, putPrefs, budgetInfo, defaultModel, deleteConversation, enabledModels, getConversation, handleChat, handleUpload, listConversations, spendSince, usageReport } from './chat';
import { ingest, listItems } from './board';
import { EFFORTS } from './models';
import { currentUser, listMembers, login, logout, members } from './auth';
import { adoptSuggestion, draftReport, followupReport, getReport, listReports, removeGuideline, submitReport, updateReport } from './reports';
import { ipAllowed, isTester, json, type Env } from './util';

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function withHeaders(res: Response): Response {
  const h = new Headers(res.headers);
  h.set('content-security-policy', CSP);
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-robots-tag', 'noindex, nofollow');
  h.set('strict-transport-security', 'max-age=31536000');
  h.set('x-frame-options', 'DENY');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    // DEV_ALLOW_ALL 은 내 컴퓨터에서 온 요청에만 통한다. 운영에서는 Cloudflare 가 실제 접속 IP 를 넣으므로 실수로 켜도 열리지 않는다.
    const from = req.headers.get('cf-connecting-ip') || '';
    if (env.DEV_ALLOW_ALL === '1' && !['', '127.0.0.1', '::1'].includes(from)) env = { ...env, DEV_ALLOW_ALL: undefined };

    // 수집 PC 가 올리는 경로만 IP 검사 대신 토큰 검사
    if (url.pathname === '/api/ingest' && req.method === 'POST') return ingest(req, env);

    // 허용 IP 가 아니면 존재하지 않는 사이트처럼 보이게 한다
    const ip = req.headers.get('cf-connecting-ip');
    if (env.DEV_ALLOW_ALL !== '1' && !ipAllowed(ip, env.ALLOWED_IPS) && !isTester(req, env)) return new Response('Not Found', { status: 404 });

    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      const a = ASSETS[url.pathname === '/' ? '/index.html' : url.pathname];
      if (!a) return new Response('Not Found', { status: 404 });
      const cache = url.pathname.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache';
      return withHeaders(new Response(req.method === 'HEAD' ? null : a.body, { headers: { 'content-type': a.type, 'cache-control': cache } }));
    }

    return withHeaders(await api(req, env, ctx, url));
  },
} satisfies ExportedHandler<Env>;

async function api(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
    try {
      if (url.pathname === '/api/members' && req.method === 'GET') return listMembers(env);
      if (url.pathname === '/api/login' && req.method === 'POST') return login(req, env);
      if (url.pathname === '/api/logout' && req.method === 'POST') return logout(req, env);

      const user = await currentUser(req, env);
      if (url.pathname === '/api/me') {
        if (!user) return json({ user: null, members: members(env) });
        const b = budgetInfo(env);
        const spent = await spendSince(env, b.since);
        return json({
          models: enabledModels(env).map(({ id, label, desc, inPrice, outPrice }) => ({ id, label, desc, inPrice, outPrice })),
          defaultModel: defaultModel(env),
          efforts: EFFORTS,
          budget: b.budget,
          spent,
          since: b.since,
          user,
        });
      }

      if (!user) return json({ error: '로그인이 필요합니다.', code: 'login' }, 401);

      if (url.pathname === '/api/chat' && req.method === 'POST') return handleChat(req, env, ctx, user);
      if (url.pathname === '/api/prefs' && req.method === 'GET') return getPrefs(env, user);
      if (url.pathname === '/api/prefs' && req.method === 'PUT') return putPrefs(req, env, user);
      if (url.pathname === '/api/upload' && req.method === 'POST') return handleUpload(req, env, user);
      if (url.pathname === '/api/usage' && req.method === 'GET') return usageReport(env);
      if (url.pathname === '/api/board' && req.method === 'GET') return listItems(url, env);

      if (url.pathname === '/api/report/draft' && req.method === 'POST') return draftReport(req, env, user);
      if (url.pathname === '/api/reports' && req.method === 'POST') return submitReport(req, env, ctx, user);
      if (url.pathname === '/api/reports' && req.method === 'GET') return listReports(url, env);
      const rm = url.pathname.match(/^\/api\/reports\/(\d+)(\/adopt|\/followup)?$/);
      if (rm && req.method === 'GET' && !rm[2]) return getReport(env, user, +rm[1]);
      if (rm && req.method === 'POST') return rm[2] === '/adopt' ? adoptSuggestion(env, user, +rm[1]) : rm[2] === '/followup' ? followupReport(req, env, ctx, user, +rm[1]) : updateReport(req, env, user, +rm[1]);
      const gm = url.pathname.match(/^\/api\/guidelines\/(\d+)$/);
      if (gm && req.method === 'DELETE') return removeGuideline(env, +gm[1]);

      if (url.pathname === '/api/conversations' && req.method === 'GET') return listConversations(env, user);
      const m = url.pathname.match(/^\/api\/conversations\/([0-9a-f-]{36})$/);
      if (m && req.method === 'GET') return getConversation(env, user, m[1]);
      if (m && req.method === 'DELETE') return deleteConversation(env, user, m[1]);

      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: '서버 오류가 났습니다.' }, 500);
    }
}
