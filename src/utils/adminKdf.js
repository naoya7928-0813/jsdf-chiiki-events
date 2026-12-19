// 運営画面のログイン: パスワードから鍵をブラウザで作る（2026-12-19。shared/session.cjs の scryptc）。
// サーバー（Cloudflare の無料プランは1回10ミリ秒まで）で scrypt を計算しないため、重い計算はここで行う。
// パスワードと作った鍵は保存しない。
import { scryptAsync } from '@noble/hashes/scrypt.js';

const toHex = (bytes) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(String(hex).match(/../g)?.map(h => parseInt(h, 16)) || []);

/** サーバーが返す値が想定の範囲か（極端な N でブラウザを固まらせない） */
export function isUsableKdf(p) {
  return !!p && p.kdf === 'scrypt'
    && Number.isInteger(p.N) && p.N >= 1024 && p.N <= 1 << 17 && (p.N & (p.N - 1)) === 0
    && Number.isInteger(p.r) && p.r >= 1 && p.r <= 16
    && Number.isInteger(p.p) && p.p >= 1 && p.p <= 4
    && Number.isInteger(p.dkLen) && p.dkLen >= 16 && p.dkLen <= 64
    && /^[0-9a-f]{16,128}$/i.test(String(p.salt || ''));
}

/**
 * scrypt でパスワードから鍵（hex）を作る。
 * @param {string} password
 * @param {{N:number,r:number,p:number,dkLen:number,salt:string}} params
 */
export async function deriveLoginProof(password, params) {
  const key = await scryptAsync(new TextEncoder().encode(String(password)), fromHex(params.salt), {
    N: params.N, r: params.r, p: params.p, dkLen: params.dkLen,
  });
  return toHex(key);
}
