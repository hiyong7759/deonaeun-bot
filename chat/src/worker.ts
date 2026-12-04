import { ASSETS } from './assets.generated';
import { budgetInfo, defaultModel, deleteConversation, enabledModels, getConversation, handleChat, handleUpload, listConversations, spendSince, usageReport } from './chat';
import { ingest, listItems } from './board';
import { EFFORTS } from './models';
import { cleanUser, ipAllowed, json, type Env } from './util';

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function withHeaders(res: Response): Response {
  const h = new Headers(res.headers);
  h.set('content-security-policy', CSP);
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'no-referrer');
  h.set('x-robots-tag', 'noindex, nofollow');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // 수집 PC 가 올리는 경로만 IP 검사 대신 토큰 검사
    if (url.pathname === '/api/ingest' && req.method === 'POST') return ingest(req, env);

    // 허용 IP 가 아니면 존재하지 않는 사이트처럼 보이게 한다
    const ip = req.headers.get('cf-connecting-ip');
    if (env.DEV_ALLOW_ALL !== '1' && !ipAllowed(ip, env.ALLOWED_IPS)) return new Response('Not Found', { status: 404 });

    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      const a = ASSETS[url.pathname === '/' ? '/index.html' : url.pathname];
      if (!a) return new Response('Not Found', { status: 404 });
      const cache = url.pathname.startsWith('/vendor/') ? 'public, max-age=86400' : 'no-cache';
      return withHeaders(new Response(req.method === 'HEAD' ? null : a.body, { headers: { 'content-type': a.type, 'cache-control': cache } }));
    }

    try {
      if (url.pathname === '/api/me') {
        const b = budgetInfo(env);
        const user = cleanUser(req.headers.get('x-user-name'));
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

      const user = cleanUser(req.headers.get('x-user-name'));
      if (!user) return json({ error: '이름을 먼저 입력하세요.' }, 401);

      if (url.pathname === '/api/chat' && req.method === 'POST') return handleChat(req, env, ctx, user);
      if (url.pathname === '/api/upload' && req.method === 'POST') return handleUpload(req, env);
      if (url.pathname === '/api/usage' && req.method === 'GET') return usageReport(env);
      if (url.pathname === '/api/board' && req.method === 'GET') return listItems(url, env);

      if (url.pathname === '/api/conversations' && req.method === 'GET') return listConversations(env, user);
      const m = url.pathname.match(/^\/api\/conversations\/([0-9a-f-]{36})$/);
      if (m && req.method === 'GET') return getConversation(env, user, m[1]);
      if (m && req.method === 'DELETE') return deleteConversation(env, user, m[1]);

      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: '서버 오류가 났습니다.' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
