// POST /api/notify
// Body: { title: string, body: string, url?: string, events?: [{id,pref,category,title,date}], batchId?: string }
//   events があれば、端末ごとに「地域・種目」の絞り込み（購読時に保存）に当てはまる新着だけで通知文を作り、
//   当てはまらない端末には送らない（shared/pushFilter.cjs）。
//   batchId があれば同じ batchId の二度目以降の呼び出しは送らない（再試行による重複通知の防止・1日保持）
//   limit / after（2026-12-19。Cloudflare の無料プランは1回の処理が10ミリ秒までのため）:
//     購読者を endpoint 順に並べ、after より後ろを limit 件だけ送る。応答の next を次の after にして呼び直す
//     （scripts/send-web-push.mjs が繰り返す）。limit が無ければ従来どおり全員に送る。
//     重複防止は「batchId ＋ その回の開始位置」ごと（途中で失敗して呼び直しても、送り終えた分は二度送らない）
// NOTIFY_SECRET 環境変数と一致した場合のみ全購読者にプッシュ通知を送信する
import webpush from 'web-push';
import { timingSafeEqual, createHash } from 'node:crypto';
import { Redis } from '@upstash/redis';
import { rateLimit } from './_security.js';
import { usableSubscription, clearWatchList, configureVapid, vapidKeyId, madeWithCurrentKey } from './_push.js';
import { sanitizeNewEvents, buildPushPayload } from '../shared/pushFilter.cjs';
import { PREFECTURE_TO_REGION } from '../src/data/regionMap.js';

const redis = new Redis({
  url:   process.env.KV_REST_API_URL,
  token: process.env.KV_REST_API_TOKEN,
});
const KEY   = 'push:subscriptions';

/** タイミング攻撃に耐性のあるシークレット比較 */
function secretMatches(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── 認証チェック（総当たり抑止のレートリミット付き） ──────────
  // 小分け送信で1回の配信に複数回呼ぶため 60回/10分/IP（シークレットは推測できない長さの乱数）
  if (!await rateLimit(req, res, 'notify', 60, 600)) return;
  const secret = req.headers['x-notify-secret'] || req.body?.secret;
  if (!secretMatches(secret, process.env.NOTIFY_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { title, body, url = '/' } = req.body ?? {};
  if (!title || !body) return res.status(400).json({ error: 'title and body are required' });
  const newEvents = sanitizeNewEvents(req.body?.events);
  // 新着の実数（上限で切った回の判定用）。送られてこなければ件数どおり
  const newCount = Number.isFinite(Number(req.body?.count)) ? Math.max(Number(req.body.count), newEvents.length) : newEvents.length;
  const batchId = typeof req.body?.batchId === 'string' ? req.body.batchId.slice(0, 64) : '';
  const limitRaw = Number(req.body?.limit);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 0; // 0 = 全員
  const after = typeof req.body?.after === 'string' ? req.body.after.slice(0, 2048) : '';

  // ── VAPID 設定 ────────────────────────────────────────────
  if (!configureVapid()) {
    return res.status(500).json({ error: 'VAPID env vars not configured' });
  }
  const keyId = vapidKeyId();

  // ── 全購読者取得 ──────────────────────────────────────────
  let allSubs;
  try {
    allSubs = await redis.hgetall(KEY);
  } catch (err) {
    console.error('[notify] redis error', err);
    return res.status(500).json({ error: 'Failed to retrieve subscriptions' });
  }

  if (!allSubs || Object.keys(allSubs).length === 0) {
    return res.status(200).json({ sent: 0, failed: 0, message: 'No subscribers' });
  }

  // 同じ回の通知を二度送らない（curl の再試行・ワークフローの再実行）。Redis が使えなければ送る（可用性優先）
  if (batchId) {
    // 先頭の回は従来と同じキー（小分けにしない呼び出しと重複を判定し合える）
    const key = after
      ? `push:batch:${batchId}:${createHash('sha256').update(after).digest('hex').slice(0, 16)}`
      : `push:batch:${batchId}`;
    try {
      const first = await redis.set(key, '1', { nx: true, ex: 86400 });
      if (first === null) return res.status(200).json({ sent: 0, failed: 0, duplicate: true });
    } catch { /* 判定できないときは送る */ }
  }

  const payload = JSON.stringify({ title, body, url, icon: '/icons/icon-192.png' });
  // 端末ごとの通知文（地域・種目の絞り込みがある端末だけ作り直す）。当てはまる新着が無ければ送らない
  const payloadFor = (sub) => {
    if (!newEvents.length || !sub.filter) return payload;
    const p = buildPushPayload(newEvents, sub.filter, PREFECTURE_TO_REGION, newCount);
    return p ? JSON.stringify({ ...p, icon: '/icons/icon-192.png' }) : null;
  };

  // ── 送信に使えない購読（不正な endpoint・鍵の欠落・壊れた JSON）は送らずに削除 ──
  // ハッシュのフィールド名（保存時の endpoint）で消す。値が壊れていても確実に消せるように
  const invalidFields = [];
  const subs = [];
  // endpoint 順に並べ、今回の範囲（after より後ろを limit 件）だけを扱う。
  // 位置ではなく endpoint で区切るので、途中で失効した購読を消しても次の回がずれない
  const fields = Object.keys(allSubs).sort();
  const start = after ? fields.findIndex(f => f > after) : 0;
  const slice = start < 0 ? [] : (limit ? fields.slice(start, start + limit) : fields.slice(start));
  const next = limit && start >= 0 && start + limit < fields.length ? slice[slice.length - 1] : null;
  let oldKey = 0;
  for (const field of slice) {
    const raw = allSubs[field];
    const sub = usableSubscription(raw);
    if (!sub) invalidFields.push(field);
    // 作り直す前の VAPID 鍵で作った購読は、送っても届かない（プッシュサービスが拒否する）ので消す。
    // 利用者がアプリを開けば、新しい鍵で自動的に登録し直される（src/hooks/usePushNotification.js）
    else if (!madeWithCurrentKey(sub, keyId)) { invalidFields.push(field); oldKey++; }
    else subs.push(sub);
  }

  // ── 並列送信（410 Gone → 自動削除） ──────────────────────
  let sent = 0, failed = 0, skipped = 0;
  const staleEndpoints = [];

  await Promise.allSettled(
    subs.map(async sub => {
      const body = payloadFor(sub);
      if (!body) { skipped++; return; }
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys, expirationTime: sub.expirationTime ?? null }, body);
        sent++;
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          staleEndpoints.push(sub.endpoint);
        } else {
          console.error('[notify] sendNotification error', err.statusCode, sub.endpoint);
        }
        failed++;
      }
    })
  );

  // 期限切れ・不正な購読を Redis から削除（お気に入りの見守り登録も外す）
  const removeList = [...staleEndpoints, ...invalidFields];
  if (removeList.length > 0) {
    await redis.hdel(KEY, ...removeList).catch(() => {});
    await Promise.allSettled(removeList.map(ep => clearWatchList(ep)));
  }
  if (invalidFields.length > 0) {
    console.warn(`[notify] 送信に使えない購読を ${invalidFields.length} 件削除しました`);
  }

  return res.status(200).json({
    sent, failed, skipped, removed: staleEndpoints.length, invalid: invalidFields.length - oldKey, oldKey,
    total: fields.length, next,
  });
}
