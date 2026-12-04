// 브라우저에서 쓰는 라이브러리를 public/vendor 로 복사한다. 외부망에서 CDN 이 막혀도 동작하게 하려는 것.
import fs from 'node:fs';
const files = [
  ['node_modules/marked/lib/marked.umd.js', 'public/vendor/marked.umd.js'],
  ['node_modules/dompurify/dist/purify.min.js', 'public/vendor/purify.min.js'],
  ['node_modules/mammoth/mammoth.browser.min.js', 'public/vendor/mammoth.browser.min.js'],
];
fs.mkdirSync('public/vendor', { recursive: true });
for (const [from, to] of files) { fs.copyFileSync(from, to); console.log('copied', to); }

// highlight.js 는 브라우저용 단일 파일이 없어 esbuild 로 묶는다.
import { execSync } from 'node:child_process';
execSync('npx esbuild scripts/hl-entry.js --bundle --minify --format=iife --outfile=public/vendor/highlight.min.js', { stdio: 'inherit' });
