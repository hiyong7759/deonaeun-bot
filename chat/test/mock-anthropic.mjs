// 테스트용 모의 Anthropic 서버. 실제 API 키·비용 없이 스트리밍·저장·파일 경로를 확인한다.
import http from 'node:http';
import fs from 'node:fs';

const PORT = Number(process.env.MOCK_PORT || 8799);
const LOG = process.env.MOCK_LOG || '/tmp/mock-requests.jsonl';
fs.writeFileSync(LOG, '');
let fileSeq = 0;

const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);

function lastText(body) {
  const m = body.messages?.at(-1);
  const c = typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : m?.content || [];
  return c.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://x');

  if (req.method === 'POST' && url.pathname === '/v1/messages') {
    const body = JSON.parse(raw.toString());
    fs.appendFileSync(LOG, JSON.stringify({ path: req.url, headers: { beta: req.headers['anthropic-beta'] }, body }) + '\n');
    const q = lastText(body);
    if (!body.stream) { // 신고 정리용 일반(비스트리밍) 호출
      const ask = q.includes('모호') && q.includes('아직 질문 안 함');
      const j = JSON.stringify(ask ? { ask: '어떤 화면에서 그랬나요?' } : { title: '파일 올린 뒤 답변 없음', category: q.includes('품질') ? 'quality' : 'bug', severity: q.includes('심각도 높음') ? 'high' : 'medium', summary: '첨부 후 응답이 오지 않음', steps: '파일 첨부 후 전송', expected: '답변 표시', suggestion: q.includes('품질') ? '표는 꼭 필요할 때만 사용한다.' : '', reply: '이렇게 정리했어요.' });
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ id: 'msg_mock_json', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: j }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 500, output_tokens: 120 } }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const base = { id: 'msg_mock' + Date.now(), type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 800 } };
    sse(res, 'message_start', { message: base });
    let idx = 0;

    if (q.includes('거절테스트')) {
      sse(res, 'message_delta', { delta: { stop_reason: 'refusal', stop_sequence: null, stop_details: { type: 'refusal', category: 'cyber', explanation: 'x' } }, usage: { output_tokens: 0 } });
      sse(res, 'message_stop', {}); return res.end();
    }

    // 생각 블록
    sse(res, 'content_block_start', { index: idx, content_block: { type: 'thinking', thinking: '', signature: '' } });
    for (const t of ['질문을 ', '확인하고 ', '정리합니다.']) sse(res, 'content_block_delta', { index: idx, delta: { type: 'thinking_delta', thinking: t } });
    sse(res, 'content_block_delta', { index: idx, delta: { type: 'signature_delta', signature: 'sig_mock' } });
    sse(res, 'content_block_stop', { index: idx }); idx++;

    let searches = 0;
    if (q.includes('검색')) {
      sse(res, 'content_block_start', { index: idx, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } });
      sse(res, 'content_block_delta', { index: idx, delta: { type: 'input_json_delta', partial_json: '{"query":"KRDS 최신 버전"}' } });
      sse(res, 'content_block_stop', { index: idx }); idx++;
      sse(res, 'content_block_start', { index: idx, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [
        { type: 'web_search_result', title: 'KRDS 공식 사이트', url: 'https://www.krds.go.kr', encrypted_content: 'enc1', page_age: null },
        { type: 'web_search_result', title: '행정안전부 가이드', url: 'https://www.mois.go.kr', encrypted_content: 'enc2', page_age: null },
      ] } });
      sse(res, 'content_block_stop', { index: idx }); idx++; searches = 1;
    }

    if (q.includes('느린답')) { // 중단 테스트용: 천천히 오래 보낸다. 중간에 끊기면 기록을 남긴다.
      let closed = false; res.on('close', () => { if (!closed) fs.appendFileSync(LOG, JSON.stringify({ upstreamAborted: true }) + '\n'); });
      sse(res, 'content_block_start', { index: idx, content_block: { type: 'text', text: '' } });
      for (let i = 0; i < 200 && !res.destroyed; i++) { sse(res, 'content_block_delta', { index: idx, delta: { type: 'text_delta', text: `조각${i} ` } }); await new Promise((r) => setTimeout(r, 50)); }
      if (res.destroyed) return;
      closed = true;
      sse(res, 'content_block_stop', { index: idx });
      sse(res, 'message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 400 } });
      sse(res, 'message_stop', {}); return res.end();
    }
    const answer = q.includes('긴답')
      ? '# 제목\n\n| 항목 | 값 |\n|---|---|\n| A | 1 |\n| B | 2 |\n\n```js\nconsole.log("hi")\n```\n\n- 목록1\n- 목록2\n'
      : `모의 응답입니다. 받은 모델: ${body.model}. 질문 길이: ${q.length}자.`;
    sse(res, 'content_block_start', { index: idx, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < answer.length; i += 6) { sse(res, 'content_block_delta', { index: idx, delta: { type: 'text_delta', text: answer.slice(i, i + 6) } }); await new Promise((r) => setTimeout(r, 8)); }
    sse(res, 'content_block_stop', { index: idx });
    sse(res, 'message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { input_tokens: 1200, output_tokens: 340, cache_creation_input_tokens: 0, cache_read_input_tokens: 800, ...(searches ? { server_tool_use: { web_search_requests: searches } } : {}) } });
    sse(res, 'message_stop', {});
    return res.end();
  }

  if (req.method === 'POST' && /^\/v1\/claude_code\/routines\/[^/]+\/fire$/.test(url.pathname)) {
    fs.appendFileSync(LOG, JSON.stringify({ path: req.url, fire: true, auth: req.headers.authorization, beta: req.headers['anthropic-beta'], body: JSON.parse(raw.toString()) }) + '\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'routine_fire', claude_code_session_id: 'session_mock', claude_code_session_url: 'https://claude.ai/code/session_mock' }));
  }
  if (req.method === 'POST' && url.pathname === '/v1/files') {
    fs.appendFileSync(LOG, JSON.stringify({ path: req.url, bytes: raw.length, ct: req.headers['content-type']?.slice(0, 40) }) + '\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: 'file_mock_' + ++fileSeq, type: 'file', filename: 'x', mime_type: 'application/pdf', size_bytes: raw.length, created_at: new Date().toISOString(), downloadable: false }));
  }
  if (req.method === 'DELETE' && url.pathname.startsWith('/v1/files/')) {
    fs.appendFileSync(LOG, JSON.stringify({ path: req.url, method: 'DELETE' }) + '\n');
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: url.pathname.split('/').pop(), type: 'file_deleted' }));
  }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'mock: ' + req.url } }));
});
server.listen(PORT, '127.0.0.1', () => console.log('mock anthropic on', PORT));
