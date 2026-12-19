/**
 * usePushNotification
 * Web Push (VAPID) 購読の登録・解除を管理するカスタムフック
 *
 * 状態:
 *   status     – 'unsupported' | 'ios-not-installed' | 'ready' | 'subscribed'
 *   loading    – 処理中フラグ
 *   error      – 最後のエラーメッセージ（null = エラーなし）
 *
 * 操作:
 *   subscribe()   – 購読開始（許可ダイアログ → サーバー登録）
 *   unsubscribe() – 購読解除
 */
import { useState, useEffect, useCallback } from 'react';
import { urlBase64ToUint8Array, sameServerKey } from '../utils/pushKey';

// ── ブラウザ判定ユーティリティ ────────────────────────────────
function detectEnv() {
  if (typeof window === 'undefined') return { supported: false, reason: 'ssr' };

  // iOS 検出（iPhone / iPad / iPod + iPad Pro）
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  // ホーム画面から起動されたか（standalone モード）
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;

  // iOS は standalone でなければ Push 不可
  if (isIOS && !isStandalone) {
    return { supported: false, reason: 'ios-not-installed' };
  }

  // 基本 API チェック
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { supported: false, reason: 'unsupported' };
  }

  return { supported: true, reason: null };
}

/**
 * 購読状態が変わったことを知らせるイベント名。
 * 設定画面（このフック）と、バッジ表示のためだけに状態を見る側
 * （usePushSubscribed）を、互いを知らないまま同期させる。
 */
export const PUSH_CHANGE_EVENT = 'jsdf-push-change';

function emitPushChange(subscribed) {
  try {
    window.dispatchEvent(new CustomEvent(PUSH_CHANGE_EVENT, { detail: { subscribed } }));
  } catch { /* CustomEvent 非対応環境では黙って諦める（バッジが出ないだけ） */ }
}

// ── 新着通知の地域・種目の絞り込み（空＝すべて）。端末に保存し、購読情報と一緒にサーバーへ送る ──
const FILTER_KEY = 'jsdf-push-filter';
export function loadPushFilter() {
  try {
    const v = JSON.parse(localStorage.getItem(FILTER_KEY) || 'null');
    return {
      regions: Array.isArray(v?.regions) ? v.regions.filter(x => typeof x === 'string') : [],
      categories: Array.isArray(v?.categories) ? v.categories.filter(x => typeof x === 'string') : [],
    };
  } catch { return { regions: [], categories: [] }; }
}
function savePushFilter(f) {
  try { localStorage.setItem(FILTER_KEY, JSON.stringify(f)); } catch { /* 保存できない環境 */ }
}

/**
 * 通知の公開鍵（VAPID）が作り直されていたら、今の購読を新しい鍵で作り直す（アプリ起動時に1回）。
 * 2026-12-19 の Cloudflare 移行で鍵を作り直した。古い鍵の購読には届かないため、
 * 通知をオンにしていた人がアプリを開いたときに、操作なしで登録し直す（許可は済んでいるのでダイアログは出ない）。
 * 通知をオンにしていない人・判断できない環境では何もしない（サーバーへも問い合わせない）。
 * @returns {Promise<'unsupported'|'off'|'offline'|'unknown'|'current'|'refreshed'|'failed'>}
 */
export async function refreshPushKeyIfRotated() {
  try {
    if (!detectEnv().supported) return 'unsupported';
    if (Notification.permission !== 'granted') return 'off';
    if (navigator.onLine === false) return 'offline';
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return 'off';
    const usedKey = sub.options && sub.options.applicationServerKey;
    if (!usedKey) return 'unknown';
    const keyRes = await fetch('/api/subscribe');
    if (!keyRes.ok) return 'failed';
    const { publicKey } = await keyRes.json();
    if (sameServerKey(usedKey, publicKey) !== false) return 'current';

    const oldEndpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});
    let next;
    try {
      next = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
    } catch {
      emitPushChange(false);   // 作り直せなかった（古い購読は届かないので、オフとして扱う）
      return 'failed';
    }
    const saveRes = await fetch('/api/subscribe', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ subscription: next.toJSON(), filter: loadPushFilter(), oldEndpoint }),
    });
    emitPushChange(true);   // 見守り（お気に入りの変更通知）も新しい宛先で登録し直される
    return saveRes.ok ? 'refreshed' : 'failed';
  } catch {
    return 'failed';
  }
}

export function usePushNotification() {
  const { supported, reason } = detectEnv();

  // 通知の登録・解除はサーバーへの保存を伴うため、オフラインでは行えない。
  // 通知の許可ダイアログだけ出して失敗させると分かりにくいので、先に止める。
  const offlineNow = () => {
    try { return navigator.onLine === false; } catch { return false; }
  };

  const [subscribed, setSubscribed] = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [error,      setError]      = useState(null);
  const [filter,     setFilterState] = useState(loadPushFilter);

  // ── 初期状態チェック（既存購読の確認） ───────────────────
  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.ready
      .then(reg => reg.pushManager.getSubscription())
      .then(sub => setSubscribed(!!sub))
      .catch(() => {});
  }, [supported]);

  // ── 購読開始 ─────────────────────────────────────────────
  const subscribe = useCallback(async () => {
    if (!supported) return;
    if (offlineNow()) {
      setError('オフラインのため通知を設定できません。通信できる状態でお試しください。');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // 通知許可リクエスト
      const permission = await Notification.requestPermission();
      if (permission === 'denied') {
        setError('通知がブロックされています。ブラウザの設定から「許可」に変更してください。');
        return;
      }
      if (permission !== 'granted') {
        setError('通知を許可してください。');
        return;
      }

      // VAPID 公開鍵を取得（/api/subscribe の GET に統合）
      const keyRes = await fetch('/api/subscribe');
      if (!keyRes.ok) throw new Error(`VAPID key fetch failed: ${keyRes.status}`);
      const { publicKey } = await keyRes.json();

      // ServiceWorker 準備待ち（タイムアウト 10 秒）
      const swReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('ServiceWorker ready timeout')), 10000)
        ),
      ]);

      // Push 購読を作成
      const sub = await swReg.pushManager.subscribe({
        userVisibleOnly:      true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      // サーバーに保存
      const saveRes = await fetch('/api/subscribe', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ subscription: sub.toJSON(), filter: loadPushFilter() }),
      });
      if (!saveRes.ok) throw new Error(`Subscribe API failed: ${saveRes.status}`);

      setSubscribed(true);
      emitPushChange(true);
    } catch (err) {
      console.error('[usePushNotification] subscribe error', err);
      // エラー種別に応じてメッセージを分ける
      if (err.name === 'NotAllowedError') {
        setError('通知の許可が必要です。ブラウザの設定から許可してください。');
      } else if (err.message.includes('timeout')) {
        setError('サービスワーカーの準備に失敗しました。ページを再読み込みして再試行してください。');
      } else {
        setError(`通知の設定に失敗しました（${err.message}）`);
      }
    } finally {
      setLoading(false);
    }
  }, [supported]);

  // ── 購読解除 ─────────────────────────────────────────────
  const unsubscribe = useCallback(async () => {
    if (!supported) return;
    if (offlineNow()) {
      setError('オフラインのため通知を解除できません。通信できる状態でお試しください。');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const swReg = await navigator.serviceWorker.ready;
      const sub   = await swReg.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/subscribe', {
          method:  'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ endpoint: sub.endpoint }),
        });
        await sub.unsubscribe();
      }
      setSubscribed(false);
      emitPushChange(false);
    } catch (err) {
      console.error('[usePushNotification] unsubscribe error', err);
      setError('通知の解除に失敗しました。');
    } finally {
      setLoading(false);
    }
  }, [supported]);

  // ── 地域・種目の絞り込みを変える（購読中ならサーバーの登録も同じ endpoint で上書きする） ──
  const updateFilter = useCallback(async (next) => {
    const prev = loadPushFilter();
    setFilterState(next);
    savePushFilter(next);
    if (!supported || !subscribed) return;
    if (offlineNow()) {
      setError('オフラインのため通知の対象を変更できません。通信できる状態でお試しください。');
      setFilterState(prev); savePushFilter(prev);
      return;
    }
    setError(null);
    try {
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.getSubscription();
      if (!sub) return;
      const res = await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), filter: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      setError('通知の対象を保存できませんでした。時間をおいて再度お試しください。');
      setFilterState(prev); savePushFilter(prev);
    }
  }, [supported, subscribed]);

  return { supported, reason, subscribed, loading, error, subscribe, unsubscribe, filter, updateFilter };
}
