// Web Push の公開鍵（VAPID）の扱い。画面（usePushNotification）と Service Worker（sw.js）で共有する。
//
// 2026-12-19 の Cloudflare 移行で VAPID 鍵を作り直した（旧鍵の控えが無かったため）。
// 古い鍵で作った購読には新しい鍵で送れないので、アプリを開いたときに購読の鍵を確かめ、
// 違っていれば新しい鍵で作り直す（通知の許可は済んでいるので、許可ダイアログは出ない）。

/** base64url の公開鍵 → Uint8Array（pushManager.subscribe の applicationServerKey 用） */
export function urlBase64ToUint8Array(base64String) {
  const s = String(base64String || '');
  const padding = '='.repeat((4 - (s.length % 4)) % 4);
  const base64 = (s + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

/** ArrayBuffer / Uint8Array → base64url（末尾の = なし） */
export function toBase64Url(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 購読に使われている鍵（subscription.options.applicationServerKey）が、サーバーの公開鍵と同じか。
 * 判断できないとき（古いブラウザで options が無い等）は null を返す。作り直さない側に倒すため。
 */
export function sameServerKey(subscriptionKey, publicKey) {
  if (!subscriptionKey || typeof publicKey !== 'string' || !publicKey) return null;
  try {
    return toBase64Url(subscriptionKey) === publicKey.trim().replace(/=+$/, '');
  } catch {
    return null;
  }
}
