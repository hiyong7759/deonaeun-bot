// public/ 의 화면 파일을 Worker 코드 안에 넣는다(src/assets.generated.ts 생성).
// 정적 파일을 따로 올리는 기능(Workers Static Assets)을 쓰지 않아서, 배포가 스크립트 하나만 올리는 일이 된다.
import fs from 'node:fs';
import path from 'node:path';

const root = 'public';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const out = {};
(function walk(dir) {
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) { walk(p); continue; }
    const ext = path.extname(name).toLowerCase();
    if (!TYPES[ext]) throw new Error(`지원하지 않는 파일 형식: ${p}`);
    out['/' + path.relative(root, p).split(path.sep).join('/')] = { type: TYPES[ext], body: fs.readFileSync(p, 'utf8') };
  }
})(root);

const src = `// 자동 생성 파일 — 직접 고치지 않는다. \`npm run build\` 로 다시 만든다.
export const ASSETS: Record<string, { type: string; body: string }> = ${JSON.stringify(out)};
`;
fs.writeFileSync('src/assets.generated.ts', src);
const kb = Math.round(Buffer.byteLength(src) / 1024);
console.log(`화면 파일 ${Object.keys(out).length}개 → src/assets.generated.ts (${kb}KB)`);
