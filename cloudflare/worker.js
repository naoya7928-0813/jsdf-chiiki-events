// Cloudflare Workers の入口（2026-12-19 に Vercel から移行。docs/CLOUDFLARE_MIGRATION.md）。
//
// ⚠️ 無料プランで動かす前提。無料プランの Worker は「1日10万回まで・1回の処理（CPU）10ミリ秒まで」。
//   - 静的ファイル（画面・events.json・静的HTML・画像）は Worker を通さずに配信される＝回数に数えない・無料で無制限。
//     Worker を通すのは wrangler.jsonc の assets.run_worker_first に書いたパスだけ（API・イベント個別ページ・画面のURL）。
//   - 重い処理を Worker で行わない。シェア画像の生成（旧 /api/og）は廃止、管理者ログインのパスワード照合は
//     ブラウザ側で鍵を作る方式（shared/session.cjs の scryptc）、通知の一斉送信は小分け（api/notify.js）。
//
// 振り分け:
//   /api/admin/<action> … api/admin/[action].js（運営API）
//   /api/<name>         … api/<name>.js（Vercel の Node 形式ハンドラを nodeAdapter で動かす）
//   /event/<id>         … middleware.js の renderEventPage（個別ページの title・説明・構造化データ）
//   / ・/list 等の画面URL … index.html（SPA。html_handling:none では / が index.html に結び付かないため）。/admin/<地本> は admin.html
//   /_internal/*        … 公開しない（運営APIが内部で読む過去イベントのアーカイブ）
//   それ以外            … 静的ファイル（無ければ 404.html）
import { runNodeHandler } from './nodeAdapter.js';
import { renderEventPage } from '../middleware.js';
import vercelConfig from '../vercel.json';
import { headersForPath } from '../shared/hostHeaders.cjs';
import { siteUrl } from '../shared/siteUrl.cjs';

import adminAction from '../api/admin/[action].js';
import manualEvents from '../api/manual-events.js';
import notify from '../api/notify.js';
import report from '../api/report.js';
import subscribe from '../api/subscribe.js';
import transit from '../api/transit.js';
import view from '../api/view.js';
import watch from '../api/watch.js';
import weather from '../api/weather.js';

// 公開する API（api/ の先頭 "_" でないファイル。shared/cloudflareWorker.test.cjs が api/ と突き合わせる）
export const API_ROUTES = {
  'manual-events': manualEvents,
  notify,
  report,
  subscribe,
  transit,
  view,
  watch,
  weather,
};

// SPA の画面URL（src/App.jsx の ROUTE_SCREENS と /event/<id>）。ここに無いパスは 404.html
export const SPA_PATHS = new Set(['/', '/list', '/favorites', '/settings', '/notifications']);
const ADMIN_PREF_RE = /^\/admin\/[a-z]+\/?$/;   // vercel.json の /admin/:pref([a-z]+) と同じ
const EVENT_RE = /^\/event\/[^/]+\/?$/;

const HEADER_RULES = vercelConfig.headers || [];

/** Worker が作った応答に、静的ファイルと同じ配信ヘッダー（vercel.json）を付ける */
function withSiteHeaders(response, pathname) {
  const res = new Response(response.body, response);
  for (const [k, v] of headersForPath(HEADER_RULES, pathname)) {
    if (!res.headers.has(k)) res.headers.set(k, v);
  }
  return res;
}

// ── 自サイトへの fetch を Worker の中で済ませる ─────────────────────
// API・個別ページは自サイトの /data/events.json や /api/manual-events を URL で読む（Vercel 時代の作り）。
// Workers から自分のドメインへ fetch すると外へ出て戻ってくる（回数にも数える）ため、
// 自サイト宛ては静的ファイルなら ASSETS、API なら同じ Worker の振り分けへ直接渡す。
let bridgeEnv = null;
let ownHosts = new Set();
const originalFetch = globalThis.fetch.bind(globalThis);

function isOwn(url) {
  return ownHosts.has(url.host);
}

async function internalFetch(input, init) {
  const req = input instanceof Request && init === undefined ? input : new Request(input, init);
  const url = new URL(req.url);
  if (!bridgeEnv || !isOwn(url)) return originalFetch(req);
  if (url.pathname.startsWith('/api/')) return dispatchApi(req, url);
  return bridgeEnv.ASSETS.fetch(req);
}

function installFetchBridge(env, url) {
  bridgeEnv = env;
  const hosts = new Set([url.host]);
  try { hosts.add(new URL(siteUrl(env)).host); } catch { /* 既定値のみ */ }
  ownHosts = hosts;
  if (globalThis.fetch !== internalFetch) globalThis.fetch = internalFetch;
}

// ── 振り分け ────────────────────────────────────────────────
async function dispatchApi(request, url) {
  const parts = url.pathname.replace(/\/+$/, '').split('/'); // ['', 'api', name, action?]
  if (parts[2] === 'admin' && parts.length === 4 && parts[3]) {
    return runNodeHandler(adminAction, request, { action: decodeURIComponent(parts[3]) });
  }
  const handler = parts.length === 3 && Object.prototype.hasOwnProperty.call(API_ROUTES, parts[2])
    ? API_ROUTES[parts[2]] : null;
  if (!handler) {
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return runNodeHandler(handler, request);
}

function assetRequest(env, request, path) {
  const u = new URL(request.url);
  u.pathname = path;
  u.search = '';
  return env.ASSETS.fetch(new Request(u.toString(), { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers: request.headers }));
}

async function notFound(env, request) {
  const page = await assetRequest(env, request, '/404.html');
  return new Response(page.body, { status: 404, headers: page.headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    installFetchBridge(env, url);
    const path = url.pathname;

    if (path.startsWith('/api/')) {
      return withSiteHeaders(await dispatchApi(request, url), path);
    }

    // 運営APIが内部で読むファイル。外からは見せない（data/ を public/ に置かないのと同じ方針）
    if (path === '/_internal' || path.startsWith('/_internal/')) {
      return withSiteHeaders(await notFound(env, request), path);
    }

    if (EVENT_RE.test(path) && (request.method === 'GET' || request.method === 'HEAD')) {
      const page = await renderEventPage(request, { fetchImpl: internalFetch, env });
      if (page) return withSiteHeaders(page, path);
      return withSiteHeaders(await assetRequest(env, request, '/index.html'), path);
    }

    if (SPA_PATHS.has(path.replace(/\/+$/, '') || '/')) {
      return withSiteHeaders(await assetRequest(env, request, '/index.html'), path);
    }
    if (ADMIN_PREF_RE.test(path)) {
      return withSiteHeaders(await assetRequest(env, request, '/admin.html'), path);
    }

    // run_worker_first に無いパスはここへ来ない（静的配信が先に答える）。念のため静的ファイルへ渡す
    return env.ASSETS.fetch(request);
  },
};
