'use strict';
// 送信に使える購読かの判定（api/_push.js の usableSubscription）。
// 購読先の検査を入れる前に保存された不正な値（endpoint が "test"）が残り、通知のたびに失敗し続けていた（2026-06〜10）。
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// @upstash/redis のコンストラクタ用ダミー（本テストでは redis を使わない）
process.env.KV_REST_API_URL = process.env.KV_REST_API_URL || 'https://example.invalid';
process.env.KV_REST_API_TOKEN = process.env.KV_REST_API_TOKEN || 'x';

const push = () => import('../api/_push.js');
const VALID = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' },
};

test('正規の購読は JSON 文字列でもオブジェクトでも通す', async () => {
  const { usableSubscription } = await push();
  assert.deepStrictEqual(usableSubscription(JSON.stringify(VALID)), VALID);
  assert.deepStrictEqual(usableSubscription(VALID), VALID);
  for (const ep of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://db5.notify.windows.com/x']) {
    assert.ok(usableSubscription({ ...VALID, endpoint: ep }), ep);
  }
});

test('本番に残っていた endpoint "test" は使えない', async () => {
  const { usableSubscription } = await push();
  assert.strictEqual(usableSubscription(JSON.stringify({ ...VALID, endpoint: 'test' })), null);
});

test('正規のプッシュサービス以外・http・鍵の欠落・壊れた JSON は使えない', async () => {
  const { usableSubscription } = await push();
  const bad = [
    { ...VALID, endpoint: 'https://evil.example.com/push' },
    { ...VALID, endpoint: 'http://fcm.googleapis.com/fcm/send/abc' },
    { ...VALID, endpoint: undefined },
    { ...VALID, keys: { p256dh: VALID.keys.p256dh } },
    { ...VALID, keys: { auth: VALID.keys.auth } },
    { ...VALID, keys: { p256dh: '', auth: '' } },
    { ...VALID, keys: undefined },
  ];
  for (const b of bad) assert.strictEqual(usableSubscription(b), null, JSON.stringify(b));
  for (const raw of ['{broken', '', null, undefined, 42, '"str"', '[]']) {
    assert.strictEqual(usableSubscription(raw), null, String(raw));
  }
});

test('通知API・見守り通知は送信前に usableSubscription を通している', () => {
  const notify = fs.readFileSync(path.join(__dirname, '..', 'api', 'notify.js'), 'utf8');
  const pushSrc = fs.readFileSync(path.join(__dirname, '..', 'api', '_push.js'), 'utf8');
  assert.ok(/usableSubscription\(raw\)/.test(notify), 'notify.js が判定を通していない');
  assert.ok(!/JSON\.parse\(raw\)/.test(notify), 'notify.js が判定を通さずに購読を読んでいる');
  assert.ok(/usableSubscription\(raw\)/.test(pushSrc), 'sendToWatchers が判定を通していない');
});

// ── VAPID 鍵の作り直し（2026-12-19 Cloudflare 移行。旧鍵の控えが無く作り直した） ──
test('VAPID の連絡先: VAPID_SUBJECT → VAPID_EMAIL → サイトURL（個人のメールを必須にしない）', async () => {
  const { vapidSubject } = await push();
  assert.strictEqual(vapidSubject({ VAPID_SUBJECT: 'https://example.jp' }), 'https://example.jp');
  assert.strictEqual(vapidSubject({ VAPID_EMAIL: 'a@example.jp' }), 'mailto:a@example.jp');
  assert.strictEqual(vapidSubject({ VAPID_EMAIL: 'mailto:a@example.jp' }), 'mailto:a@example.jp');
  assert.match(vapidSubject({}), /^https:\/\//);
});

test('公開鍵の識別子で、作り直す前の鍵の購読を見分ける', async () => {
  const { vapidKeyId, madeWithCurrentKey } = await push();
  const a = vapidKeyId('BAAA_key-one'), b = vapidKeyId('BBBB_key-two');
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.notStrictEqual(a, b);
  assert.strictEqual(vapidKeyId('BAAA_key-one='), a, '末尾の = の有無で変わらない');
  assert.strictEqual(vapidKeyId(''), '');
  assert.strictEqual(madeWithCurrentKey({ ...VALID, vk: a }, a), true);
  assert.strictEqual(madeWithCurrentKey({ ...VALID, vk: b }, a), false);
  assert.strictEqual(madeWithCurrentKey(VALID, a), false, 'vk の無い購読は作り直す前の鍵');
  assert.strictEqual(madeWithCurrentKey({ ...VALID, vk: '' }, ''), false, '鍵が未設定なら送らない');
});

test('購読の保存で鍵の識別子を残し、送信側は今の鍵の購読だけに送る', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'api', f), 'utf8');
  assert.ok(/vk:\s*vapidKeyId\(\)/.test(read('subscribe.js')), 'subscribe.js が vk を保存していない');
  assert.ok(/madeWithCurrentKey\(sub, keyId\)/.test(read('notify.js')), 'notify.js が鍵を確かめていない');
  assert.ok(/madeWithCurrentKey\(sub, keyId\)/.test(read('_push.js')), 'sendToWatchers が鍵を確かめていない');
});

test('画面と Service Worker は公開鍵を付けて購読を作り直す', async () => {
  const { urlBase64ToUint8Array, toBase64Url, sameServerKey } = await import('../src/utils/pushKey.js');
  const webpush = require('web-push');
  const { publicKey } = webpush.generateVAPIDKeys();
  const bytes = urlBase64ToUint8Array(publicKey);
  assert.strictEqual(bytes.length, 65);
  assert.strictEqual(toBase64Url(bytes), publicKey.replace(/=+$/, ''));
  assert.strictEqual(sameServerKey(bytes.buffer, publicKey), true);
  assert.strictEqual(sameServerKey(bytes.buffer, webpush.generateVAPIDKeys().publicKey), false);
  assert.strictEqual(sameServerKey(null, publicKey), null, '判断できないときは作り直さない');

  const sw = fs.readFileSync(path.join(__dirname, '..', 'src', 'sw.js'), 'utf8');
  const change = sw.slice(sw.indexOf("'pushsubscriptionchange'"));
  assert.ok(/applicationServerKey/.test(change), 'SW の購読更新が公開鍵を渡していない');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.jsx'), 'utf8');
  assert.ok(/refreshPushKeyIfRotated\(\)/.test(app), '起動時の鍵の確認が呼ばれていない');
});
