'use strict';
// 運営画面のログイン: ブラウザ（src/utils/adminKdf.js・@noble/hashes）で作る鍵が、
// サーバー（shared/session.cjs・Node の scrypt）の保存値と一致すること（2026-12-19 Cloudflare 移行）。
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const S = require('./session.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '../src/utils/adminKdf.js')).href);

test('ブラウザで作った鍵でサーバーの照合が通る（日本語・記号を含むパスワードも）', async () => {
  const { deriveLoginProof, isUsableKdf } = await load();
  for (const pw of ['Abc-123_xyz', 'パスワード！テスト', ' 前後に空白 ']) {
    const stored = S.hashPassword(pw);
    const params = S.kdfParams(stored);
    assert.ok(isUsableKdf(params));
    const proof = await deriveLoginProof(pw, params);
    assert.equal(S.verifyProof(proof, stored), true, pw);
    assert.equal(S.verifyProof(await deriveLoginProof(`${pw}x`, params), stored), false);
  }
});

test('isUsableKdf は極端な値（ブラウザを固まらせる N 等）を受け付けない', async () => {
  const { isUsableKdf } = await load();
  const ok = S.dummyKdfParams('u', 's');
  assert.ok(isUsableKdf(ok));
  assert.ok(!isUsableKdf({ ...ok, N: 1 << 20 }));
  assert.ok(!isUsableKdf({ ...ok, N: 3000 }));
  assert.ok(!isUsableKdf({ ...ok, kdf: 'argon2' }));
  assert.ok(!isUsableKdf({ ...ok, salt: 'zz' }));
  assert.ok(!isUsableKdf(null));
});
