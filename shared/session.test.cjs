'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const S = require('./session.cjs');

test('hashPassword/verifyPassword: scrypt ラウンドトリップ（新規は scryptc 形式）', () => {
  const stored = S.hashPassword('correct horse');
  assert.ok(stored.startsWith('scryptc$'));
  assert.equal(S.verifyPassword('correct horse', stored), true);
  assert.equal(S.verifyPassword('wrong', stored), false);
});

// ── ブラウザで鍵を作るログイン（scryptc。2026-12-19 Cloudflare 無料プランの処理時間対策） ──
const nodeCrypto = require('node:crypto');
const legacyHash = (pw) => {
  const salt = nodeCrypto.randomBytes(16);
  const h = nodeCrypto.scryptSync(pw, salt, 32, { N: 16384 });
  return ['scrypt', 16384, salt.toString('hex'), h.toString('hex')].join('$');
};
const clientKey = (pw, stored) => {
  const p = S.kdfParams(stored);
  return nodeCrypto.scryptSync(pw, Buffer.from(p.salt, 'hex'), p.dkLen, { N: p.N, r: p.r, p: p.p }).toString('hex');
};

test('旧形式 scrypt$ はパスワード無しで scryptc$ に変換でき、同じパスワードで通る', () => {
  const old = legacyHash('pw-1');
  assert.equal(S.verifyPassword('pw-1', old), true);
  const conv = S.toClientKdfHash(old);
  assert.ok(conv.startsWith('scryptc$16384$'));
  assert.equal(S.verifyProof(clientKey('pw-1', conv), conv), true);
  assert.equal(S.verifyProof(clientKey('pw-2', conv), conv), false);
  assert.equal(S.verifyPassword('pw-1', conv), true);   // サーバーで計算する経路も通る
  assert.equal(S.verifyPassword('pw-2', conv), false);
  assert.equal(S.toClientKdfHash(conv), conv);           // 2回変換しても変わらない
  assert.equal(S.toClientKdfHash('plain'), 'plain');
});

test('保存値（verifier）そのものを送ってもログインできない（保存値が漏れても使えない）', () => {
  const stored = S.hashPassword('pw');
  const verifier = stored.split('$')[3];
  assert.equal(S.verifyProof(verifier, stored), false);
  // 旧形式の hashHex（＝鍵そのもの）は、変換後は保存値に残らない
  const old = legacyHash('pw');
  const conv = S.toClientKdfHash(old);
  assert.ok(!conv.includes(old.split('$')[3]));
});

test('verifyProof は形式違い・scryptc 以外の保存値を受け付けない', () => {
  const stored = S.hashPassword('pw');
  assert.equal(S.verifyProof('zz', stored), false);
  assert.equal(S.verifyProof('', stored), false);
  assert.equal(S.verifyProof(clientKey('pw', stored), legacyHash('pw')), false);
  assert.equal(S.verifyProof(clientKey('pw', stored), 'pw'), false);
});

test('dummyKdfParams はユーザー名ごとに決まった値（実在アカウントと形が同じ）', () => {
  const a = S.dummyKdfParams('nobody', 'secret');
  assert.deepEqual(a, S.dummyKdfParams('nobody', 'secret'));
  assert.notEqual(a.salt, S.dummyKdfParams('other', 'secret').salt);
  assert.notEqual(a.salt, S.dummyKdfParams('nobody', 'secret2').salt);
  const real = S.kdfParams(S.hashPassword('pw'));
  assert.deepEqual(Object.keys(a).sort(), Object.keys(real).sort());
  assert.equal(a.salt.length, real.salt.length);
  assert.equal(a.N, real.N);
});
test('verifyPassword: 旧平文は allowPlaintext のときのみ許可', () => {
  assert.equal(S.verifyPassword('p', 'p', { allowPlaintext: true }), true);
  assert.equal(S.verifyPassword('p', 'p', { allowPlaintext: false }), false);
  assert.equal(S.verifyPassword('p', 'q', { allowPlaintext: true }), false);
});
test('verifyPassword: 不正な stored は false', () => {
  assert.equal(S.verifyPassword('x', ''), false);
  assert.equal(S.verifyPassword('x', 'scrypt$bad'), false);
});

test('newToken: 推測困難で十分な長さ・毎回異なる', () => {
  const a = S.newToken(), b = S.newToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
});

test('serializeSessionCookie: 安全属性を含む', () => {
  const c = S.serializeSessionCookie('tok', { maxAge: 100, secure: true, sameSite: 'Strict' });
  assert.match(c, /jsdf_admin_session=tok/);
  assert.match(c, /HttpOnly/);
  assert.match(c, /Secure/);
  assert.match(c, /SameSite=Strict/);
  assert.match(c, /Max-Age=100/);
  assert.match(c, /Path=\//);
});
test('serializeSessionCookie: secure:false で Secure を付けない（ローカル用）', () => {
  assert.doesNotMatch(S.serializeSessionCookie('t', { secure: false }), /Secure/);
});
test('clearSessionCookie: Max-Age=0', () => {
  assert.match(S.clearSessionCookie(), /Max-Age=0/);
});
test('parseCookies / getSessionToken', () => {
  const got = S.parseCookies('a=1; jsdf_admin_session=tok; b=2');
  assert.equal(got.a, '1');
  assert.equal(got.jsdf_admin_session, 'tok');
  assert.equal(S.getSessionToken({ headers: { cookie: 'jsdf_admin_session=abc' } }), 'abc');
  assert.equal(S.getSessionToken({ headers: {} }), '');
});

// ── CSRF判定（#4） ──────────────────────────────────────────────
const csrf = (o) => S.csrfDecision(o);
test('csrfDecision: GET/HEAD/OPTIONS は対象外', () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    assert.equal(csrf({ method, origin: '', isAllowedOrigin: false }).ok, true);
  }
});
test('csrfDecision: 同一オリジンのPOSTは許可', () => {
  assert.deepEqual(csrf({ method: 'POST', origin: 'https://self', isAllowedOrigin: true, secFetchSite: 'same-origin' }), { ok: true });
});
test('csrfDecision: 外部OriginのPOSTは拒否', () => {
  const d = csrf({ method: 'POST', origin: 'https://evil.example', isAllowedOrigin: false });
  assert.equal(d.ok, false); assert.equal(d.reason, 'origin_not_allowed');
});
test('csrfDecision: Sec-Fetch-Site cross-site は拒否', () => {
  const d = csrf({ method: 'POST', origin: 'https://self', isAllowedOrigin: true, secFetchSite: 'cross-site' });
  assert.equal(d.ok, false); assert.match(d.reason, /sec_fetch_site_cross-site/);
});
test('csrfDecision: Origin欠落のブラウザ書込みは拒否', () => {
  const d = csrf({ method: 'POST', origin: '', isAllowedOrigin: false, internalSecretOk: false });
  assert.equal(d.ok, false); assert.equal(d.reason, 'origin_missing');
});
test('csrfDecision: Origin欠落でも内部シークレット一致なら許可（非ブラウザ正当経路）', () => {
  assert.equal(csrf({ method: 'POST', origin: '', internalSecretOk: true }).ok, true);
});
test('csrfDecision: PATCH/PUT/DELETE も対象', () => {
  for (const method of ['PATCH', 'PUT', 'DELETE']) {
    assert.equal(csrf({ method, origin: '', internalSecretOk: false }).ok, false);
  }
});

// ── セッション有効性 / sessionVersion（#3） ─────────────────────
const TTL = { absTtl: 8 * 3600, idleTtl: 3600 };
const now = 1_800_000_000_000;
const sess = (over = {}) => ({ createdAt: now - 1000, lastSeen: now - 1000, sv: 1, ...over });
const account = (over = {}) => ({ enabled: true, sessionVersion: 1, ...over });

test('sessionStillValid: 同一versionは有効', () => {
  assert.equal(S.sessionStillValid(sess(), account(), now, TTL), true);
});
test('sessionStillValid: version不一致は無効', () => {
  assert.equal(S.sessionStillValid(sess({ sv: 1 }), account({ sessionVersion: 2 }), now, TTL), false);
});
test('sessionStillValid: 旧セッション(sv未設定)はv1扱い→v1アカウントで有効', () => {
  assert.equal(S.sessionStillValid(sess({ sv: undefined }), account({ sessionVersion: 1 }), now, TTL), true);
  // 旧セッション(v1) vs version上げ済み(v2) は無効
  assert.equal(S.sessionStillValid(sess({ sv: undefined }), account({ sessionVersion: 2 }), now, TTL), false);
});
test('sessionStillValid: 無効アカウントは拒否', () => {
  assert.equal(S.sessionStillValid(sess(), account({ enabled: false }), now, TTL), false);
});
test('sessionStillValid: 絶対期限・無操作失効', () => {
  assert.equal(S.sessionStillValid(sess({ createdAt: now - 9 * 3600 * 1000 }), account(), now, TTL), false); // 絶対期限超過
  assert.equal(S.sessionStillValid(sess({ lastSeen: now - 2 * 3600 * 1000 }), account(), now, TTL), false);  // 無操作超過
});

test('lockDurationForLevel: 指数バックオフでエスカレート＋cap', () => {
  const o = { baseSec: 300, factor: 2, maxSec: 3600 };
  assert.equal(S.lockDurationForLevel(1, o), 300);   // 5分
  assert.equal(S.lockDurationForLevel(2, o), 600);   // 10分
  assert.equal(S.lockDurationForLevel(3, o), 1200);  // 20分
  assert.equal(S.lockDurationForLevel(4, o), 2400);  // 40分
  assert.equal(S.lockDurationForLevel(5, o), 3600);  // 80分→60分でcap
  assert.equal(S.lockDurationForLevel(6, o), 3600);  // cap維持
  assert.equal(S.lockDurationForLevel(0, o), 300);   // 0以下は level1 扱い
  assert.equal(S.lockDurationForLevel(1, {}), 300);  // 既定値
});
