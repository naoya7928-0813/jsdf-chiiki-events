'use strict';
// 配信ヘッダーの唯一の出どころ（vercel.json の headers）から、Cloudflare の _headers と
// Worker の応答ヘッダーを作る処理（shared/hostHeaders.cjs。2026-12-19）
const test = require('node:test');
const assert = require('node:assert');
const H = require('./hostHeaders.cjs');
const vercel = require('../vercel.json');

test('vercel.json の headers を _headers に書き出せる（未対応の書き方が無い・同名ヘッダーの重なりが無い）', () => {
  const text = H.buildHeadersFile(vercel.headers);
  assert.match(text, /^\/\*$/m);
  assert.match(text, /^\/assets\/\*$/m);
  assert.match(text, /Content-Security-Policy: default-src 'self'/);
  assert.deepEqual(H.overlappingHeaderNames(vercel.headers), []);
});

const lower = (pairs) => Object.fromEntries(pairs.map(([k, v]) => [k.toLowerCase(), v]));

test('Worker の応答にも同じセキュリティヘッダーが付く', () => {
  const api = lower(H.headersForPath(vercel.headers, '/api/weather'));
  for (const k of ['x-frame-options', 'content-security-policy', 'strict-transport-security', 'x-content-type-options']) {
    assert.ok(api[k], `${k} が付かない`);
  }
  const ev = lower(H.headersForPath(vercel.headers, '/data/events.json'));
  assert.match(ev['cache-control'], /s-maxage=600/);
  assert.equal(lower(H.headersForPath(vercel.headers, '/event/x'))['cache-control'], undefined);
});

test('パターンの変換', () => {
  assert.ok(H.sourceToRegExp('/assets/(.*)').test('/assets/a.js'));
  assert.ok(!H.sourceToRegExp('/assets/(.*)').test('/corridor/assets/a.js'));
  assert.ok(H.sourceToRegExp('/data/events.json').test('/data/events.json'));
  assert.ok(!H.sourceToRegExp('/data/events.json').test('/data/eventsXjson'));
  assert.equal(H.sourceToHeadersPath('/icons/(.*)'), '/icons/*');
  assert.throws(() => H.sourceToRegExp('/:path*'));
  assert.ok(/同じヘッダー|と/.test(H.overlappingHeaderNames([
    { source: '/(.*)', headers: [{ key: 'X-A', value: '1' }] },
    { source: '/a/(.*)', headers: [{ key: 'x-a', value: '2' }] },
  ])[0]));
});
