// 認証セッション・パスワードの純粋ユーティリティ（I/O無し）。
// セッション本体（Redis 保存/失効）は api/_security.js が担当し、ここは
// パスワードのハッシュ化/検証・Cookie の組立/解析・トークン生成のみを提供する。
'use strict';

const crypto = require('node:crypto');

// ── パスワード（scrypt。Node 標準。ネイティブビルド不要） ────────
// 保存形式は2つ。旧データ（平文）は移行期間のみ許可。
//   "scrypt$<N>$<saltHex>$<hashHex>"      … サーバーが scrypt を計算して照合する（旧形式）
//   "scryptc$<N>$<saltHex>$<verifierHex>" … ブラウザが scrypt で鍵を作り、サーバーは SHA-256 で照合する（2026-12-19〜）
//
// scryptc を足した理由: Cloudflare の無料プランは1回の処理（CPU）が10ミリ秒までで、
// サーバーで scrypt（N=16384・約40ミリ秒）を計算するとログインが打ち切られる。
//   - ブラウザ: key = scrypt(パスワード, salt, N, r=8, p=1, 32バイト)。salt と N はログイン前の問い合わせで受け取る
//   - 保存値:   verifier = SHA-256(key)。サーバーは SHA-256(送られた key) と比べるだけ（1ミリ秒未満）
//   - 保存値が漏れても、ログインに使える key は SHA-256 を逆算できないので得られない。
//     パスワードを当てるには従来どおり1回ごとに scrypt が要る（総当りの手間は変わらない）
//   - 旧形式の hashHex は key そのものなので、パスワードを知らなくても scryptc へ変換できる（toClientKdfHash）
const SCRYPT_N = 16384, SCRYPT_KEYLEN = 32;
const SCRYPTC = 'scryptc$';
const KDF_RE = /^scryptc?\$(\d+)\$([0-9a-f]+)\$([0-9a-f]+)$/i;

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** 平文パスワードを scryptc 形式でハッシュ化（新規アカウント・パスワード変更用）。 */
function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(plain), salt, SCRYPT_KEYLEN, { N: SCRYPT_N });
  return `${SCRYPTC}${SCRYPT_N}$${salt.toString('hex')}$${sha256Hex(key)}`;
}

/** 旧形式 scrypt$ を scryptc$ に変換する（パスワード不要）。それ以外の値はそのまま返す。 */
function toClientKdfHash(stored) {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return stored;
  const m = stored.match(KDF_RE);
  if (!m || m[3].length % 2) return stored;
  return `${SCRYPTC}${Number(m[1])}$${m[2].toLowerCase()}$${sha256Hex(Buffer.from(m[3], 'hex'))}`;
}

/** 保存値から鍵の作り方（N・salt・鍵の長さ）を取り出す。scrypt$ / scryptc$ 以外は null。 */
function kdfParams(stored) {
  if (typeof stored !== 'string') return null;
  const m = stored.match(KDF_RE);
  if (!m || !Number(m[1])) return null;
  const dkLen = stored.startsWith(SCRYPTC) ? SCRYPT_KEYLEN : m[3].length / 2;
  return { kdf: 'scrypt', N: Number(m[1]), r: 8, p: 1, dkLen, salt: m[2].toLowerCase() };
}

/**
 * 存在しないユーザー（または鍵を使わない平文アカウント）に返すダミーの鍵の作り方。
 * 同じユーザー名には毎回同じ値を返し、実在するアカウントと見分けられないようにする（ユーザー名の列挙対策）。
 * @param {string} user
 * @param {string} serverSecret 外から分からないサーバー側の値（アカウント設定そのもの等）
 */
function dummyKdfParams(user, serverSecret) {
  const salt = crypto.createHmac('sha256', String(serverSecret || 'jsdf-admin'))
    .update(`kdf:${String(user || '')}`).digest('hex').slice(0, 32);
  return { kdf: 'scrypt', N: SCRYPT_N, r: 8, p: 1, dkLen: SCRYPT_KEYLEN, salt };
}

/** ブラウザが作った鍵（hex）を scryptc の保存値と照合する（軽い・タイミングセーフ）。 */
function verifyProof(proofHex, stored) {
  if (typeof stored !== 'string' || !stored.startsWith(SCRYPTC)) return false;
  if (typeof proofHex !== 'string' || !/^[0-9a-f]{64}$/i.test(proofHex)) return false;
  const verifier = (stored.split('$')[3] || '').toLowerCase();
  return timingSafeEqualStr(sha256Hex(Buffer.from(proofHex, 'hex')), verifier);
}

/** タイミングセーフ比較（長さ不一致は false）。 */
function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * パスワード検証（サーバーで scrypt を計算する。Cloudflare の無料プランでは重いので、ログイン画面は verifyProof を使う）。
 * stored が "scrypt$..." / "scryptc$..." なら scrypt 検証。
 * それ以外は平文比較（移行期間のみ。allowPlaintext=false で拒否可能）。
 */
function verifyPassword(plain, stored, { allowPlaintext = true } = {}) {
  if (typeof stored !== 'string' || !stored) return false;
  const params = kdfParams(stored);
  if (params) {
    let derived;
    try { derived = crypto.scryptSync(String(plain), Buffer.from(params.salt, 'hex'), params.dkLen, { N: params.N }); }
    catch { return false; }
    if (stored.startsWith(SCRYPTC)) return verifyProof(derived.toString('hex'), stored);
    return timingSafeEqualStr(derived.toString('hex'), stored.split('$')[3].toLowerCase());
  }
  if (stored.startsWith('scrypt$') || stored.startsWith(SCRYPTC)) return false; // 壊れたハッシュ
  // 旧方式（平文）
  if (!allowPlaintext) return false;
  return timingSafeEqualStr(plain, stored);
}

/** 推測困難なセッショントークン（URL安全）。 */
function newToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** リクエスト相関用 ID（監査ログの requestId）。 */
function newRequestId() {
  return crypto.randomUUID();
}

// ── Cookie ──────────────────────────────────────────────────────
const COOKIE_NAME = 'jsdf_admin_session';

/**
 * Set-Cookie 値を組み立てる（HttpOnly/Secure/SameSite/Max-Age/Path）。
 * @param {string} value セッショントークン（空文字＝失効用）
 * @param {object} opts { maxAge(秒), secure, sameSite }
 */
function serializeSessionCookie(value, opts = {}) {
  const { maxAge = 60 * 60 * 8, secure = true, sameSite = 'Strict' } = opts;
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'HttpOnly',
    'Path=/',
    `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** 失効用 Cookie（Max-Age=0）。 */
function clearSessionCookie(opts = {}) {
  return serializeSessionCookie('', { ...opts, maxAge: 0 });
}

/** Cookie ヘッダ文字列をパースして { name: value } を返す。 */
function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || !header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

/** リクエストからセッショントークンを取り出す。 */
function getSessionToken(req) {
  const cookies = parseCookies(req && req.headers && req.headers.cookie);
  return cookies[COOKIE_NAME] || '';
}

// ── CSRF（同一オリジン）判定（純粋・テスト可能） ────────────────
// 状態変更メソッドのみ対象。GET/HEAD/OPTIONS は対象外（プリフライトを壊さない）。
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF判定（純粋）。I/O や許可リストは呼び出し側が解決して渡す。
 * @param {object} a
 *   method            HTTPメソッド
 *   origin            Origin ヘッダ（無ければ falsy）
 *   secFetchSite      Sec-Fetch-Site ヘッダ（無ければ falsy）
 *   isAllowedOrigin   origin が自サイト許可originと完全一致なら true
 *   internalSecretOk  Origin欠落を許す正当な非ブラウザ経路（専用シークレット一致）なら true
 * @returns {{ok:true} | {ok:false, reason:string}}
 */
function csrfDecision({ method, origin, secFetchSite, isAllowedOrigin, internalSecretOk }) {
  const m = String(method || 'GET').toUpperCase();
  if (!STATE_CHANGING.has(m)) return { ok: true };
  if (origin) {
    if (!isAllowedOrigin) return { ok: false, reason: 'origin_not_allowed' };
  } else if (!internalSecretOk) {
    // ブラウザ由来の状態変更で Origin 欠落は原則拒否
    return { ok: false, reason: 'origin_missing' };
  }
  // Sec-Fetch-Site があるなら same-origin 必須（cross-site/same-site は拒否）
  if (secFetchSite && String(secFetchSite).toLowerCase() !== 'same-origin') {
    return { ok: false, reason: 'sec_fetch_site_' + String(secFetchSite).toLowerCase() };
  }
  return { ok: true };
}

/**
 * セッションがまだ有効か（純粋）。redis から読んだ session データと、再解決した
 * アカウントを突き合わせる。無効化・絶対期限・無操作失効・sessionVersion不一致を判定。
 * @param {object} data    セッションデータ { createdAt, lastSeen, sv? }
 * @param {object} account 設定から再解決したアカウント（enabled/sessionVersion 等）
 * @param {number} now     現在時刻(ms)
 * @param {object} ttl     { absTtl, idleTtl }（秒）
 */
function sessionStillValid(data, account, now, { absTtl, idleTtl }) {
  if (!data || !account) return false;
  if (account.enabled === false) return false;                 // 無効化で即失効
  if (now - data.createdAt > absTtl * 1000) return false;      // 絶対期限
  if (now - data.lastSeen > idleTtl * 1000) return false;      // 無操作失効
  // sessionVersion 照合（未指定の旧セッション/旧アカウントは 1 とみなす）
  const sv = Number(data.sv != null ? data.sv : 1);
  const acctSv = Number(account.sessionVersion != null ? account.sessionVersion : 1);
  if (sv !== acctSv) return false;
  return true;
}

/**
 * ログインロックの継続時間（秒）を、そのアカウントの累積ロック回数（level）から算出する（純粋）。
 * 指数バックオフ: baseSec * factor^(level-1) を maxSec で頭打ち。
 *   level=1 → baseSec（既定5分）, 2 → 10分, 3 → 20分, 4 → 40分, 5 → 60分(cap) …
 * ＝ ロックを繰り返すほど待ち時間が伸びる（総当り耐性を段階的に強化）。
 * @param {number} level 1以上の整数（そのアカウントが何回目のロックか）
 * @param {object} opts  { baseSec=300, factor=2, maxSec=3600 }
 */
function lockDurationForLevel(level, { baseSec = 300, factor = 2, maxSec = 3600 } = {}) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  const b = Math.max(1, Number(baseSec) || 300);
  const f = Math.max(1, Number(factor) || 2);
  const cap = Math.max(b, Number(maxSec) || b);
  const raw = b * Math.pow(f, lv - 1);
  return Math.min(cap, Math.round(raw));
}

module.exports = {
  hashPassword, verifyPassword, timingSafeEqualStr, newToken, newRequestId,
  toClientKdfHash, kdfParams, dummyKdfParams, verifyProof, SCRYPT_N, SCRYPT_KEYLEN,
  COOKIE_NAME, serializeSessionCookie, clearSessionCookie, parseCookies, getSessionToken,
  STATE_CHANGING, csrfDecision, sessionStillValid, lockDurationForLevel,
};
