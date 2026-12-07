import { guidelineText } from './reports';
import Anthropic, { toFile } from '@anthropic-ai/sdk';
import { EFFORTS, MODELS, estimateCost, modelById, type ModelInfo, type Tokens } from './models';
import { budgetWindowStart, json, kstDateString, kstDayStart, type Env, TEST_USER, TEST_DAILY_USD } from './util';

const MAX_TOKENS = 32000;
const MAX_CONTINUE = 6; // pause_turn 이어받기 상한
const MAX_INLINE_CHARS = 400_000;
const FILE_EXPIRE_SEC = 90 * 86400;
const MAX_ROW_BYTES = 1_500_000;

const DEFAULT_SYSTEM = `IMPORTANT: Write ALL of your thinking/reasoning in Korean (한국어). Never think in English, even briefly.
당신은 공공기관 웹서비스 구축·운영(SI/SM) 업무를 하는 UI/UX·웹기획 부서의 업무 도우미입니다.
- 생각(추론) 과정도 한국어로 합니다. 한국어로 답합니다. 결론을 먼저 말하고 근거를 짧게 붙입니다.
- 확인되지 않은 것은 추측이라고 밝히고, 사실과 구분합니다.
- 표·목록은 내용이 실제로 표·목록일 때만 씁니다.`;

export function client(env: Env) {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL || undefined });
}

export function enabledModels(env: Env): ModelInfo[] {
  const only = (env.ENABLED_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return only.length ? MODELS.filter((m) => only.includes(m.id)) : MODELS;
}

export function defaultModel(env: Env): string {
  const list = enabledModels(env);
  return list.find((m) => m.id === env.DEFAULT_MODEL)?.id || list[0]?.id || MODELS[0].id;
}

// ── 사용량 ────────────────────────────────────────────────────────────────
export async function spendSince(env: Env, since: string, user?: string): Promise<number> {
  const row = user
    ? await env.DB.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM usage WHERE created_at >= ? AND user = ?').bind(since, user).first<{ s: number }>()
    : await env.DB.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM usage WHERE created_at >= ?').bind(since).first<{ s: number }>();
  return row?.s || 0;
}

export function budgetInfo(env: Env) {
  return {
    budget: Number(env.MONTHLY_BUDGET_USD || 80),
    since: budgetWindowStart(Number(env.BUDGET_RESET_DAY || 1)),
    dailyLimit: Number(env.DAILY_USER_LIMIT_USD || 0),
  };
}

// ── 파일 올리기 ───────────────────────────────────────────────────────────
const UPLOAD_TYPES: Record<string, 'image' | 'document'> = {
  'image/png': 'image', 'image/jpeg': 'image', 'image/gif': 'image', 'image/webp': 'image',
  'application/pdf': 'document',
  'text/plain': 'document', // 텍스트·Word 에서 뽑은 글
};

export async function handleUpload(req: Request, env: Env, user: string): Promise<Response> {
  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const kind = UPLOAD_TYPES[type];
  if (!kind) return json({ error: '이미지(png·jpg·gif·webp)·PDF·텍스트만 올릴 수 있습니다.' }, 415);
  let name = 'file';
  try { name = decodeURIComponent(req.headers.get('x-file-name') || 'file'); } catch {}
  name = name.replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 120);
  const buf = await req.arrayBuffer();
  const limit = kind === 'image' ? 5 * 1024 * 1024 : type === 'text/plain' ? 10 * 1024 * 1024 : 30 * 1024 * 1024;
  if (!buf.byteLength) return json({ error: '빈 파일입니다.' }, 400);
  if (buf.byteLength > limit) return json({ error: `파일이 너무 큽니다(최대 ${limit / 1048576}MB).` }, 413);
  try {
    const f = await client(env).files.upload({
      file: await toFile(new Blob([buf], { type }), name, { type }),
      expires_in_seconds: FILE_EXPIRE_SEC,
    });
    await env.DB.prepare('INSERT OR IGNORE INTO uploads (file_id, user, created_at) VALUES (?,?,?)').bind(f.id, user, new Date().toISOString()).run();
    return json({ fileId: f.id, kind, name });
  } catch (e) {
    return apiError(e);
  }
}

function apiError(e: unknown): Response {
  if (e instanceof Anthropic.APIError) {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 502;
    return json({ error: friendly(e) }, status);
  }
  return json({ error: String((e as Error)?.message || e) }, 500);
}

function friendly(e: InstanceType<typeof Anthropic.APIError>): string {
  if (e instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다. 관리자에게 알려주세요.';
  if (e instanceof Anthropic.RateLimitError) return '요청이 많아 잠시 제한됐습니다. 잠시 후 다시 시도하세요.';
  if (e instanceof Anthropic.PermissionDeniedError) return '이 키로는 사용할 수 없는 기능입니다: ' + e.message;
  return `API 오류(${e.status ?? '?'}): ${e.message}`;
}

// ── 대화 ──────────────────────────────────────────────────────────────────
interface Attachment { name: string; kind: 'text' | 'image' | 'document'; text?: string; fileId?: string }
interface ChatBody { conversationId?: string; message: string; attachments?: Attachment[]; model?: string; effort?: string; webSearch?: boolean; replace?: 'regenerate' | 'edit' }

const enc = new TextEncoder();

export async function handleChat(req: Request, env: Env, ctx: ExecutionContext, user: string): Promise<Response> {
  let body: ChatBody;
  try { body = await req.json(); } catch { return json({ error: '잘못된 요청입니다.' }, 400); }

  const replace = body.replace === 'regenerate' || body.replace === 'edit' ? body.replace : null;
  let message = String(body.message || '').trim();
  let atts = Array.isArray(body.attachments) ? body.attachments.slice(0, 8) : [];
  if (replace && !body.conversationId) return json({ error: '대화를 찾을 수 없습니다.' }, 404);
  if (replace === 'edit' && !message) return json({ error: '수정할 질문을 입력하세요.' }, 400);
  if (!replace && !message && !atts.length) return json({ error: '내용이 비어 있습니다.' }, 400);
  if (message.length > 200_000) return json({ error: '메시지가 너무 깁니다.' }, 413);

  const allowed = enabledModels(env);
  const info = allowed.find((m) => m.id === (body.model || defaultModel(env)));
  if (!info) return json({ error: '사용할 수 없는 모델입니다.' }, 400);
  const effort = (EFFORTS as readonly string[]).includes(body.effort || '') ? body.effort! : 'high';

  // 한도 확인
  const b = budgetInfo(env);
  const monthly = await spendSince(env, b.since);
  if (b.budget > 0 && monthly >= b.budget) return json({ error: `이번 기간 예산($${b.budget})에 도달해 새 요청을 막았습니다.`, code: 'budget' }, 429);
  const daily = user === TEST_USER ? TEST_DAILY_USD : b.dailyLimit;
  if (daily > 0) {
    const today = await spendSince(env, kstDayStart(), user);
    if (today >= daily) return json({ error: `오늘 개인 한도($${daily})에 도달했습니다.`, code: 'daily' }, 429);
  }

  // 대화 불러오기
  let convId = body.conversationId || '';
  let history: { role: string; content: any }[] = [];
  let isNew = true;
  let replaceFrom = 0; // 다시 생성·수정: 이 id 부터(마지막 질문과 그 답) 지우고 새로 저장
  let userBlocks: any[] = [];
  if (convId) {
    const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND user = ?').bind(convId, user).first();
    if (!conv) return json({ error: '대화를 찾을 수 없습니다.' }, 404);
    isNew = false;
    const rows = (await env.DB.prepare('SELECT id, role, content, meta FROM messages WHERE conversation_id = ? ORDER BY id').bind(convId).all<{ id: number; role: string; content: string; meta: string | null }>()).results;
    let cut = rows.length;
    if (replace) {
      cut = rows.map((r) => r.role).lastIndexOf('user');
      if (cut < 0) return json({ error: '다시 보낼 질문이 없습니다.' }, 400);
      const last = rows[cut];
      replaceFrom = last.id;
      const blocks = JSON.parse(last.content) as any[];
      const meta = last.meta ? JSON.parse(last.meta) : {};
      atts = meta.attachments || [];
      if (replace === 'regenerate') { userBlocks = blocks; message = String(meta.text || ''); }
      else userBlocks = [...(blocks.at(-1)?.type === 'text' ? blocks.slice(0, -1) : blocks), { type: 'text', text: message }];
    }
    history = rows.slice(0, cut).map((r) => ({ role: r.role, content: JSON.parse(r.content) }));
  } else {
    convId = crypto.randomUUID();
  }

  if (!replace) {
    // 첨부 파일은 본인이 올린 것만 쓸 수 있다
    const fids = [...new Set(atts.filter((a) => a.fileId).map((a) => String(a.fileId)))];
    if (fids.length) {
      const own = await env.DB.prepare(`SELECT file_id FROM uploads WHERE user = ? AND file_id IN (${fids.map(() => '?').join(',')})`).bind(user, ...fids).all<{ file_id: string }>();
      if (own.results.length !== fids.length) return json({ error: '첨부 파일을 찾을 수 없습니다. 다시 올려 주세요.' }, 400);
    }
    // 사용자 메시지 블록: 첨부 → 질문 순
    for (const a of atts) {
      if (a.kind === 'text') {
        const t = String(a.text || '');
        if (t.length > MAX_INLINE_CHARS) return json({ error: `'${a.name}' 이(가) 너무 깁니다(최대 ${MAX_INLINE_CHARS.toLocaleString()}자).` }, 413);
        userBlocks.push({ type: 'text', text: `<attachment name="${String(a.name).replace(/"/g, "'")}">\n${t}\n</attachment>` });
      } else if (a.fileId && (a.kind === 'image' || a.kind === 'document')) {
        userBlocks.push(a.kind === 'image'
          ? { type: 'image', source: { type: 'file', file_id: a.fileId } }
          : { type: 'document', source: { type: 'file', file_id: a.fileId }, title: String(a.name).slice(0, 120) });
      }
    }
    userBlocks.push({ type: 'text', text: message || '(첨부 파일을 확인해 주세요)' });
  }
  // D1 한 행은 2MB 까지라, 넘으면 답을 받고도 저장에 실패한다 → 보내기 전에 막는다
  if (enc.encode(JSON.stringify(userBlocks)).byteLength > MAX_ROW_BYTES) return json({ error: '첨부한 글이 너무 깁니다. 파일을 나누거나 줄여서 보내 주세요(한 번에 약 1.5MB).' }, 413);

  const system = [{ type: 'text', text: `${env.SYSTEM_PROMPT || DEFAULT_SYSTEM}${await guidelineText(env)}${await personalText(env, user)}\n오늘 날짜: ${kstDateString()} (한국시간)\n\n[언어] 생각(thinking) 과정과 답변 모두 한국어로만 쓴다. Your thinking must be in Korean only.` }];
  const tools = body.webSearch ? [{ type: info.searchTool, name: 'web_search', max_uses: 5 }] : undefined;
  const betas = info.fallback ? ['server-side-fallback-2026-07-01'] : [];

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  let open = true;
  const send = async (o: unknown) => {
    if (!open) return;
    try { await writer.write(enc.encode(`data: ${JSON.stringify(o)}\n\n`)); } catch { open = false; }
  };

  const work = (async () => {
    const api = client(env);
    const tok: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, searches: 0 };
    const assistantBlocks: any[] = [];
    let stop: string | null = null;
    let stopDetails: any = null;
    let fellBack = false;
    let servedBy = info.id;
    let aborted = false; // 사용자가 중단(연결 끊김)
    let partial = ''; // 진행 중이던 응답의 글자(중단 시 저장용)
    let partialChars = 0;
    try {
      await send({ t: 'meta', conversationId: convId });
      let msgs: any[] = [...history, { role: 'user', content: userBlocks }];

      for (let i = 0; i < MAX_CONTINUE; i++) {
        const stream = api.beta.messages.stream({
          model: info.id,
          max_tokens: MAX_TOKENS,
          system,
          messages: msgs,
          thinking: { type: 'adaptive', display: 'summarized' },
          output_config: { effort: effort as any },
          // 사람이 읽고 생각한 뒤 이어 묻는 채팅이라 5분을 넘기는 일이 많다 → 1시간 캐시
          cache_control: { type: 'ephemeral', ttl: '1h' },
          ...(tools ? { tools: tools as any } : {}),
          ...(info.fallback ? { fallbacks: 'default' as const } : {}),
          betas,
        } as any);

        partial = ''; partialChars = 0;
        let startUsage: any = {};
        for await (const ev of stream as AsyncIterable<any>) {
          if (!open) { aborted = true; stream.abort(); break; } // 화면을 닫거나 중단하면 생성도 멈춰 비용을 아낀다
          if (ev.type === 'message_start') startUsage = ev.message?.usage || {};
          else if (ev.type === 'content_block_start') {
            const cb = ev.content_block;
            if (cb.type === 'thinking') await send({ t: 'think_start' });
            else if (cb.type === 'server_tool_use') await send({ t: 'status', d: '웹 검색 중…' });
            else if (cb.type === 'web_search_tool_result') await send({ t: 'status', d: Array.isArray(cb.content) ? `검색 결과 ${cb.content.length}건 확인` : '검색 오류' });
            else if (cb.type === 'fallback') await send({ t: 'status', d: '다른 모델로 이어서 답하는 중…' });
          } else if (ev.type === 'content_block_delta') {
            if (ev.delta.type === 'text_delta') { partial += ev.delta.text; partialChars += ev.delta.text.length; await send({ t: 'text', d: ev.delta.text }); }
            else if (ev.delta.type === 'thinking_delta') { partialChars += ev.delta.thinking.length; await send({ t: 'think', d: ev.delta.thinking }); }
          }
        }
        if (aborted) { addInput(tok, startUsage); tok.output += Math.ceil(partialChars / 2); break; } // 중단: 출력 토큰은 글자 수로 추정
        const fin: any = await stream.finalMessage();
        const u = fin.usage || {};
        addInput(tok, u);
        tok.output += u.output_tokens || 0;
        tok.searches += u.server_tool_use?.web_search_requests || 0;
        if ((u.iterations || []).some((x: any) => x.type === 'fallback_message')) { fellBack = true; servedBy = fin.model || servedBy; }
        stop = fin.stop_reason;
        stopDetails = fin.stop_details || null;
        assistantBlocks.push(...fin.content);
        if (stop === 'pause_turn') { msgs = [...msgs, { role: 'assistant', content: fin.content }]; continue; }
        break;
      }

      const cost = estimateCost(info, tok);
      const now = new Date().toISOString();
      const stmts = [
        env.DB.prepare('INSERT INTO usage (user, conversation_id, model, input_tokens, output_tokens, cache_read, cache_write, searches, cost_usd, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .bind(user, convId, info.id, tok.input, tok.output, tok.cacheRead, tok.cacheWrite, tok.searches, cost, now),
      ];

      if (aborted) {
        stop = 'aborted';
        if (partial.trim()) assistantBlocks.push({ type: 'text', text: partial });
        if (!assistantBlocks.length) { await env.DB.batch(stmts); return; } // 아무것도 안 나왔으면 비용만 남긴다
      }
      if (stop === 'refusal' || !assistantBlocks.length) {
        await env.DB.batch(stmts); // 비용은 남기되 대화에는 넣지 않는다
        await send({ t: 'error', d: stop === 'refusal' ? `안전 정책으로 답할 수 없는 요청입니다${stopDetails?.category ? ` (${stopDetails.category})` : ''}. 표현을 바꿔 다시 시도해 보세요.` : '빈 응답이 왔습니다. 다시 시도해 주세요.' });
        return;
      }

      const title = (message || atts[0]?.name || '새 대화').replace(/\s+/g, ' ').slice(0, 40);
      const userMeta = JSON.stringify({ text: message, attachments: atts.map((a) => ({ name: a.name, kind: a.kind, fileId: a.fileId })) });
      const asstMeta = JSON.stringify({ model: info.id, servedBy, fellBack, effort, tokens: tok, cost, stop });
      if (replaceFrom) stmts.push(env.DB.prepare('DELETE FROM messages WHERE conversation_id = ? AND id >= ?').bind(convId, replaceFrom));
      if (isNew) {
        stmts.unshift(env.DB.prepare('INSERT INTO conversations (id, user, title, model, created_at, updated_at) VALUES (?,?,?,?,?,?)').bind(convId, user, title, info.id, now, now));
      } else {
        stmts.unshift(env.DB.prepare('UPDATE conversations SET updated_at = ?, model = ? WHERE id = ?').bind(now, info.id, convId));
      }
      stmts.push(
        env.DB.prepare('INSERT INTO messages (conversation_id, role, content, meta, created_at) VALUES (?,?,?,?,?)').bind(convId, 'user', JSON.stringify(userBlocks), userMeta, now),
        env.DB.prepare('INSERT INTO messages (conversation_id, role, content, meta, created_at) VALUES (?,?,?,?,?)').bind(convId, 'assistant', JSON.stringify(assistantBlocks), asstMeta, now),
      );
      await env.DB.batch(stmts);
      await send({ t: 'done', title, cost, context: tok.input + tok.cacheRead + tok.cacheWrite + (tok.cacheWrite1h || 0), tokens: tok, model: info.id, servedBy, fellBack, stop, blocks: assistantBlocks.filter((x) => x.type === 'server_tool_use' || x.type === 'web_search_tool_result') });
    } catch (e) {
      const msg = e instanceof Anthropic.APIError ? friendly(e) : String((e as Error)?.message || e);
      await send({ t: 'error', d: msg });
    } finally {
      open && (await writer.close().catch(() => {}));
    }
  })();
  ctx.waitUntil(work);

  return new Response(readable, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}

function addInput(tok: Tokens, u: any) {
  tok.input += u.input_tokens || 0;
  tok.cacheRead += u.cache_read_input_tokens || 0;
  const c = u.cache_creation;
  if (c) { tok.cacheWrite += c.ephemeral_5m_input_tokens || 0; tok.cacheWrite1h = (tok.cacheWrite1h || 0) + (c.ephemeral_1h_input_tokens || 0); }
  else tok.cacheWrite1h = (tok.cacheWrite1h || 0) + (u.cache_creation_input_tokens || 0); // 내역이 없으면 요청한 1시간 캐시로 본다
}

// ── 개인 지침(내 답변 스타일) ──────────────────────────────────────────────
const MAX_PREFS = 1500;
async function personalText(env: Env, user: string): Promise<string> {
  const r = await env.DB.prepare('SELECT instructions FROM user_prefs WHERE user = ?').bind(user).first<{ instructions: string }>();
  const t = (r?.instructions || '').trim();
  return t ? `\n\n[이 사용자가 정한 답변 스타일 — 위 지침과 충돌하지 않는 범위에서 따릅니다]\n${t}` : '';
}
export async function getPrefs(env: Env, user: string) {
  const r = await env.DB.prepare('SELECT instructions FROM user_prefs WHERE user = ?').bind(user).first<{ instructions: string }>();
  return json({ instructions: r?.instructions || '', max: MAX_PREFS });
}
export async function putPrefs(req: Request, env: Env, user: string) {
  let b: any; try { b = await req.json(); } catch { return json({ error: '잘못된 요청입니다.' }, 400); }
  const t = String(b.instructions ?? '').trim();
  if (t.length > MAX_PREFS) return json({ error: `${MAX_PREFS}자까지 쓸 수 있습니다.` }, 400);
  await env.DB.prepare('INSERT INTO user_prefs (user, instructions, updated_at) VALUES (?,?,?) ON CONFLICT(user) DO UPDATE SET instructions = excluded.instructions, updated_at = excluded.updated_at')
    .bind(user, t, new Date().toISOString()).run();
  return json({ ok: true });
}

// ── 대화 목록·삭제 ─────────────────────────────────────────────────────────
export async function listConversations(env: Env, user: string) {
  const r = await env.DB.prepare('SELECT id, title, model, updated_at FROM conversations WHERE user = ? ORDER BY updated_at DESC LIMIT 200').bind(user).all();
  return json({ conversations: r.results });
}

export async function getConversation(env: Env, user: string, id: string) {
  const conv = await env.DB.prepare('SELECT id, title, model FROM conversations WHERE id = ? AND user = ?').bind(id, user).first();
  if (!conv) return json({ error: '대화를 찾을 수 없습니다.' }, 404);
  const rows = await env.DB.prepare('SELECT id, role, content, meta, created_at FROM messages WHERE conversation_id = ? ORDER BY id').bind(id).all<any>();
  const messages = rows.results.map((r) => ({ id: r.id, role: r.role, content: JSON.parse(r.content), meta: r.meta ? JSON.parse(r.meta) : null, createdAt: r.created_at }));
  return json({ conversation: conv, messages });
}

export async function deleteConversation(env: Env, user: string, id: string) {
  const conv = await env.DB.prepare('SELECT id FROM conversations WHERE id = ? AND user = ?').bind(id, user).first();
  if (!conv) return json({ error: '대화를 찾을 수 없습니다.' }, 404);
  // 올려 둔 파일은 Anthropic 쪽에서도 지운다(실패해도 대화 삭제는 진행).
  const rows = await env.DB.prepare("SELECT meta FROM messages WHERE conversation_id = ? AND role = 'user'").bind(id).all<{ meta: string }>();
  const api = client(env);
  for (const r of rows.results) {
    try {
      for (const a of JSON.parse(r.meta || '{}').attachments || []) {
        if (!a.fileId) continue;
        const own = await env.DB.prepare('DELETE FROM uploads WHERE file_id = ? AND user = ?').bind(a.fileId, user).run();
        if (own.meta.changes) await api.files.delete(a.fileId).catch(() => {});
      }
    } catch {}
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM messages WHERE conversation_id = ?').bind(id),
    env.DB.prepare('DELETE FROM conversations WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

export async function usageReport(env: Env) {
  const b = budgetInfo(env);
  const total = await spendSince(env, b.since);
  const byUser = await env.DB.prepare('SELECT user, COUNT(*) AS n, SUM(cost_usd) AS cost FROM usage WHERE created_at >= ? GROUP BY user ORDER BY cost DESC').bind(b.since).all();
  const byModel = await env.DB.prepare('SELECT model, COUNT(*) AS n, SUM(cost_usd) AS cost FROM usage WHERE created_at >= ? GROUP BY model ORDER BY cost DESC').bind(b.since).all();
  const tester = { name: TEST_USER, today: await spendSince(env, kstDayStart(), TEST_USER), dailyLimit: TEST_DAILY_USD };
  return json({ since: b.since, budget: b.budget, total, byUser: byUser.results, byModel: byModel.results, tester });
}

export { modelById };
