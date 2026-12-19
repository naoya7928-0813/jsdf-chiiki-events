'use strict';
// Cloudflare Workers の入口（cloudflare/worker.js）・設定（wrangler.jsonc）・変換層（cloudflare/nodeAdapter.js）の検査。
// 2026-12-19 に Vercel から移行。ここがずれると API が 404 になる・画面URLが 404.html になる・レート制限を素通りされる。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = (...p) => path.join(__dirname, '..', ...p);
const read = (f) => fs.readFileSync(root(f), 'utf8');
const workerSrc = read('cloudflare/worker.js');
// JSONC のコメントを外して読む（文字列中の // は URL が無いので素朴に外してよい）
const wrangler = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/mg, '').replace(/,(\s*[}\]])/g, '$1'));

test('公開API（api/ の先頭 "_" でないファイル）がすべて Worker の振り分けにある', () => {
  const files = fs.readdirSync(root('api')).filter(f => f.endsWith('.js') && !f.startsWith('_')).map(f => f.replace(/\.js$/, ''));
  const block = workerSrc.match(/export const API_ROUTES = \{([\s\S]*?)\};/)[1];
  const keys = [...block.matchAll(/^\s*'?([a-z-]+)'?\s*[:,]/mg)].map(m => m[1]);
  assert.deepEqual([...keys].sort(), [...files].sort());
  for (const f of files) assert.ok(workerSrc.includes(`from '../api/${f}.js'`), `${f} を import していない`);
  assert.ok(workerSrc.includes("from '../api/admin/[action].js'"));
});

test('画面のURL（App.jsx の ROUTE_SCREENS）が Worker と wrangler.jsonc の両方にある', () => {
  const app = read('src/App.jsx');
  const routes = [...app.match(/const ROUTE_SCREENS = \{([\s\S]*?)\};/)[1].matchAll(/'(\/[^']*)'/g)].map(m => m[1]);
  const spa = [...workerSrc.match(/export const SPA_PATHS = new Set\(\[([^\]]*)\]\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual([...spa].sort(), [...routes].sort());
  const first = wrangler.assets.run_worker_first;
  for (const r of routes) assert.ok(first.includes(r), `${r} が run_worker_first に無い（404.html になる）`);
  for (const p of ['/api/*', '/event/*', '/_internal/*', '/admin/*']) assert.ok(first.includes(p), `${p} が run_worker_first に無い`);
});

test('wrangler.jsonc: .html の URL をそのまま使い、無いパスは 404、本番の印がある', () => {
  assert.equal(wrangler.assets.html_handling, 'none');
  assert.equal(wrangler.assets.not_found_handling, '404-page');
  assert.equal(wrangler.assets.directory, './dist');
  assert.equal(wrangler.vars.APP_ENV, 'production');
  assert.equal(wrangler.vars.LEGACY_PLAINTEXT_PASSWORDS, 'false');
  assert.ok(wrangler.compatibility_flags.includes('nodejs_compat'));
  // 静的ファイル（events.json 等）を Worker に通さない（無料プランの回数に数えない）
  for (const p of wrangler.assets.run_worker_first) assert.ok(!/^\/(data|assets|icons|events)/.test(p), p);
});

test('シェア画像はサイト共通（その場で画像を作る /api/og は廃止）', () => {
  assert.ok(!fs.existsSync(root('api/og.js')));
  const mw = read('middleware.js');
  assert.ok(!/\/api\/og\?|\/api\/og`/.test(mw), 'middleware.js が /api/og を og:image にしている');
  assert.match(mw, /OGP_IMAGE = \{ path: '\/icons\/icon-512\.png'/);
});

const adapter = () => import(pathToFileURL(root('cloudflare/nodeAdapter.js')).href);

test('通信元IPは Cloudflare が付ける cf-connecting-ip だけを信じる（x-real-ip の詐称を捨てる）', async () => {
  const { trustedHeaders } = await adapter();
  const h = trustedHeaders(new Request('https://x.test/api/view', {
    headers: { 'x-real-ip': '1.1.1.1', 'x-vercel-forwarded-for': '2.2.2.2', 'x-forwarded-for': '3.3.3.3', 'cf-connecting-ip': '9.9.9.9' },
  }));
  assert.equal(h['x-real-ip'], '9.9.9.9');
  assert.equal(h['x-forwarded-for'], '9.9.9.9');
  assert.equal(h['x-vercel-forwarded-for'], undefined);
  const none = trustedHeaders(new Request('https://x.test/', { headers: { 'x-real-ip': '1.1.1.1', 'x-forwarded-for': '3.3.3.3' } }));
  assert.equal(none['x-real-ip'], undefined);
  assert.equal(none['x-forwarded-for'], undefined);
  assert.equal(none.host, 'x.test');
});

test('Node 形式のハンドラを Response にする（query・JSON 本文・ヘッダー・状態コード）', async () => {
  const { runNodeHandler } = await adapter();
  const r1 = await runNodeHandler(async (req, res) => {
    res.setHeader('X-Test', 'a');
    return res.status(201).json({ m: req.method, q: req.query, b: req.body, action: req.query.action });
  }, new Request('https://x.test/api/a?x=1&x=2&y=3', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"k":1}' }), { action: 'login' });
  assert.equal(r1.status, 201);
  assert.equal(r1.headers.get('x-test'), 'a');
  assert.deepEqual(await r1.json(), { m: 'POST', q: { x: ['1', '2'], y: '3', action: 'login' }, b: { k: 1 }, action: 'login' });

  const bad = await runNodeHandler(async (req, res) => res.json({}), new Request('https://x.test/a', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }));
  assert.equal(bad.status, 400);

  const empty = await runNodeHandler(async (req, res) => res.status(204).end(), new Request('https://x.test/a', { method: 'OPTIONS' }));
  assert.equal(empty.status, 204);

  const thrown = await runNodeHandler(async () => { throw new Error('x'); }, new Request('https://x.test/a'));
  assert.equal(thrown.status, 500);

  const silent = await runNodeHandler(async () => {}, new Request('https://x.test/a'));
  assert.equal(silent.status, 500);

  const multi = await runNodeHandler(async (req, res) => { res.setHeader('Set-Cookie', ['a=1', 'b=2']); res.status(200).end(); }, new Request('https://x.test/a'));
  assert.deepEqual(multi.headers.getSetCookie(), ['a=1', 'b=2']);
});
