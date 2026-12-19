// Cloudflare へ配信する dist/ の仕上げ（npm run build の最後に実行。2026-12-19）。
//   1. dist/_headers … 静的ファイルの配信ヘッダー。vercel.json の headers から作る（唯一の出どころ）
//   2. dist/_internal/events-archive.json … 運営画面の「過去イベント」が読むアーカイブ。
//      Cloudflare の Worker はファイルを直接読めないため静的ファイルとして同梱し、
//      公開はしない（cloudflare/worker.js が /_internal/ を外からは 404 にし、内部からだけ読む）。
// Vercel へ配信するときはどちらも使われない（害もない）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildHeadersFile, overlappingHeaderNames } = require('../shared/hostHeaders.cjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

if (!fs.existsSync(DIST)) {
  console.error('dist/ がありません。先に vite build を実行してください');
  process.exit(1);
}

const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const rules = vercel.headers || [];
const overlaps = overlappingHeaderNames(rules);
if (overlaps.length) {
  console.error(`vercel.json の headers で同じヘッダーが重なっています（_headers では値が連結される）: ${overlaps.join(' / ')}`);
  process.exit(1);
}
fs.writeFileSync(path.join(DIST, '_headers'), buildHeadersFile(rules));
console.log(`dist/_headers を作成（${rules.length} 規則）`);

const archive = path.join(ROOT, 'data', 'events-archive.json');
const internalDir = path.join(DIST, '_internal');
fs.mkdirSync(internalDir, { recursive: true });
if (fs.existsSync(archive)) {
  fs.copyFileSync(archive, path.join(internalDir, 'events-archive.json'));
  console.log(`dist/_internal/events-archive.json を同梱（${(fs.statSync(archive).size / 1024).toFixed(0)}KB）`);
} else {
  console.warn('data/events-archive.json がありません（過去イベントは手動イベントと events.json だけになります）');
}
