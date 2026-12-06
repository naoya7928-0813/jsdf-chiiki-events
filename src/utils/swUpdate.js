// ─── 新しい版に切り替わったら画面を読み直す ─────────────────────
// 画面（index.html / admin.html）は Service Worker が precache から返すため、
// デプロイ後に開いても「古い HTML → 古い画面」が出て、新しい SW が有効になった後も
// 開いているページは古いまま残る（運営画面: 2026-10-14、公開アプリのホーム画面版:
// 2026-12-07 に「新しい表示が出ない」と報告あり）。
// ホーム画面アプリは閉じても裏で残り、開き直しても読み込み直されないことが多い。
// 新しい SW が制御を引き継いだ（controllerchange）ときに読み直す。
//  - 開いた直後・画面に戻った直後（RELOAD_WINDOW_MS 以内）は自動で読み直す
//  - それ以降は画面下の案内から利用者が読み直す
//  - 裏にいる間に切り替わったときは、次に画面へ戻ったときに読み直す
//  - 保存していない入力があるとき（運営画面の編集途中。unsavedGuard.js）は自動で読み直さず案内を出す

import { hasUnsavedInput } from './unsavedGuard';

const RELOAD_WINDOW_MS = 20_000;
const RELOAD_AT_KEY = 'jsdf-sw-reload-at';
const RELOAD_COOLDOWN_MS = 60_000; // 読み直しが繰り返されないようにする

function reloadedRecently() {
  try { return Date.now() - Number(sessionStorage.getItem(RELOAD_AT_KEY) || 0) < RELOAD_COOLDOWN_MS; }
  catch { return false; }
}

function reload() {
  try { sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now())); } catch { /* ignore */ }
  window.location.reload();
}

function showUpdateNotice(message) {
  if (document.getElementById('sw-update-notice')) return;
  const bar = document.createElement('div');
  bar.id = 'sw-update-notice';
  bar.setAttribute('role', 'status');
  bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);z-index:9999;'
    + 'display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 12px;border-radius:12px;'
    + 'background:#0b2545;color:#fff;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.25);max-width:520px;margin:0 auto;';
  const text = document.createElement('span');
  text.textContent = message;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = '読み直す';
  btn.style.cssText = 'flex-shrink:0;padding:7px 12px;border-radius:8px;border:none;background:#fff;color:#0b2545;font-weight:700;font-size:13px;cursor:pointer;';
  btn.addEventListener('click', reload);
  bar.append(text, btn);
  document.body.appendChild(bar);
}

/**
 * @param {object} [opts]
 * @param {string} [opts.message] 案内の文言
 */
export function reloadOnServiceWorkerUpdate({
  message = '新しい版があります。読み直すと最新の表示になります。',
} = {}) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // 初回（SW がまだ無い）は controllerchange が来ても中身は同じなので読み直さない
  if (!navigator.serviceWorker.controller) return;
  let shownAt = Date.now();      // 最後に画面へ出てきた時刻
  let pendingReload = false;   // 裏にいる間に新しい版へ切り替わった

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const now = Date.now();
    const hidden = document.visibilityState === 'hidden';
    if (hidden) { pendingReload = true; return; }
    if (now - shownAt <= RELOAD_WINDOW_MS && !reloadedRecently() && !hasUnsavedInput()) reload();
    else showUpdateNotice(message);
  });

  // 開きっぱなしの画面でも新しい版に気付けるよう、画面に戻ったときに更新を確認する
  const check = () => navigator.serviceWorker.getRegistration().then(r => r?.update()).catch(() => {});
  check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    shownAt = Date.now();
    if (pendingReload) {
      pendingReload = false;
      if (!reloadedRecently() && !hasUnsavedInput()) { reload(); return; }
      showUpdateNotice(message);
    }
    check();
  });
}
