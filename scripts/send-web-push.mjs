#!/usr/bin/env node
// 新着の Web Push を公開サイトの /api/notify へ小分けに依頼する（scrape.yml から実行。2026-12-19）。
//
// Cloudflare の無料プランは1回の処理（CPU）が10ミリ秒まで。購読者全員へ1回で送ると収まらないため、
// 1回に CHUNK 件ずつ送り、応答の next を次の after にして最後まで繰り返す。
// 途中で失敗した回は同じ after で再試行する（送り終えた範囲はサーバーが batchId で二度送らない）。
//
// 使い方: NOTIFY_SECRET=... node scripts/send-web-push.mjs scraper/push-payload.json
//   SITE_URL を渡すとその URL へ送る（未設定・旧ドメインなら shared/siteUrl.cjs の既定）。
//   失敗してもジョブを落とさない（データ更新自体は成功しているため）。終了コードは常に 0。
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { siteUrl } = require('../shared/siteUrl.cjs');

const CHUNK = Number(process.env.WEB_PUSH_CHUNK) || 8;   // 1回に送る件数（暗号化1件 約0.5ミリ秒）
const MAX_CALLS = 500;                                   // 暴走防止（8件×500回＝4000端末）
const RETRIES = 3;

const file = process.argv[2] || 'scraper/push-payload.json';
const secret = String(process.env.NOTIFY_SECRET || '').trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  if (!fs.existsSync(file)) { console.log('[WebPush] ペイロードなし。スキップ'); return; }
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!(Number(p.count) > 0)) { console.log('[WebPush] 新着0件。スキップ'); return; }
  if (!secret) { console.log('::warning::NOTIFY_SECRET が未設定のため Web Push を送れません'); return; }

  const endpoint = `${siteUrl(process.env)}/api/notify`;
  const base = {
    title: p.title, body: p.body, url: p.url || '/', events: p.events || [], count: p.count || 0,
    batchId: p.batchId || '', limit: CHUNK,
  };
  console.log(`[WebPush] 新着 ${p.count} 件を購読者へ送信します（${CHUNK} 件ずつ）`);

  const total = { sent: 0, failed: 0, skipped: 0, removed: 0, invalid: 0 };
  let after = '';
  for (let call = 0; call < MAX_CALLS; call++) {
    let res = null;
    for (let i = 1; i <= RETRIES && !res; i++) {
      try {
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-notify-secret': secret },
          body: JSON.stringify({ ...base, after }),
          signal: AbortSignal.timeout(30000),
        });
        if (r.ok) res = await r.json();
        else if (r.status === 401 || r.status === 400) {
          console.log(`::warning::Web Push の送信が拒否されました（HTTP ${r.status}）`);
          return;
        } else console.log(`[WebPush] HTTP ${r.status}（試行 ${i}/${RETRIES}）`);
      } catch (e) {
        console.log(`[WebPush] 通信失敗: ${e && e.message}（試行 ${i}/${RETRIES}）`);
      }
      if (!res && i < RETRIES) await sleep(5000 * i);
    }
    if (!res) {
      console.log(`::warning::Web Push の送信が途中で止まりました（送信済み ${total.sent} 件。データ更新自体は成功しています）`);
      return;
    }
    if (res.duplicate) console.log('[WebPush] この範囲は送信済み（再実行）');
    for (const k of Object.keys(total)) total[k] += Number(res[k]) || 0;
    if (!res.next) break;
    after = res.next;
  }
  console.log(`[WebPush] 送信完了: 送信 ${total.sent} / 失敗 ${total.failed} / 対象外 ${total.skipped} / 失効で削除 ${total.removed + total.invalid}`);
}

main().catch((e) => {
  console.log(`::warning::Web Push の送信で例外: ${e && e.message}（データ更新自体は成功しています）`);
});
