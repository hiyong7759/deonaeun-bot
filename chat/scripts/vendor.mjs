// 브라우저에서 쓰는 라이브러리를 public/vendor 로 복사한다. 외부망에서 CDN 이 막혀도 동작하게 하려는 것.
import fs from 'node:fs';
const files = [
  ['node_modules/marked/lib/marked.umd.js', 'public/vendor/marked.umd.js'],
  ['node_modules/dompurify/dist/purify.min.js', 'public/vendor/purify.min.js'],
  ['node_modules/mammoth/mammoth.browser.min.js', 'public/vendor/mammoth.browser.min.js'],
];
fs.mkdirSync('public/vendor', { recursive: true });
for (const [from, to] of files) { fs.copyFileSync(from, to); console.log('copied', to); }
