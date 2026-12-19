// Vercel の Node 形式の API ハンドラ（handler(req, res)）を Cloudflare Workers で動かす変換層。
//
// api/*.js は Vercel の req/res（req.query・req.body・res.status().json() 等）で書かれている。
// 各ハンドラを書き換えずに Workers の Request → Response へ橋渡しする。
// 使っているのは req.method / req.url / req.headers / req.query / req.body と
// res.status / res.setHeader / res.getHeader / res.json / res.send / res.end だけ（2026-12 時点で全件確認）。

/** Vercel と同じく、同じ名前が複数あるクエリは配列にする */
export function queryObject(searchParams) {
  const q = {};
  for (const [k, v] of searchParams) {
    if (Object.prototype.hasOwnProperty.call(q, k)) q[k] = [].concat(q[k], v);
    else q[k] = v;
  }
  return q;
}

/**
 * 本文を Vercel と同じ規則で解釈する。
 * JSON は解釈して渡し、壊れた JSON は 400（Vercel も 400 を返す）。
 * @returns {{ ok: true, body: any } | { ok: false }}
 */
export async function parseBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return { ok: true, body: undefined };
  const text = await request.text();
  if (!text) return { ok: true, body: undefined };
  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (type.includes('application/json')) {
    try { return { ok: true, body: JSON.parse(text) }; } catch { return { ok: false }; }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return { ok: true, body: queryObject(new URLSearchParams(text)) };
  }
  return { ok: true, body: text };
}

/**
 * 利用者が詐称できない通信元IPを x-real-ip に入れ直したヘッダーを作る。
 * api/_security.js の clientIp は x-real-ip を最優先で信用する（Vercel が付与する値のため）。
 * Cloudflare では x-real-ip は利用者がそのまま送れてしまうので、必ず Cloudflare が付ける
 * cf-connecting-ip で上書きし、Vercel 固有のヘッダーは捨てる（レート制限の素通りを防ぐ）。
 */
export function trustedHeaders(request) {
  const h = {};
  for (const [k, v] of request.headers) h[k.toLowerCase()] = v;
  delete h['x-real-ip'];
  delete h['x-vercel-forwarded-for'];
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) {
    h['x-real-ip'] = ip;
    h['x-forwarded-for'] = ip;
  } else {
    delete h['x-forwarded-for'];
  }
  if (!h.host) h.host = new URL(request.url).host;
  return h;
}

/**
 * Node 形式のハンドラを呼び、Response を返す。
 * @param {Function} handler handler(req, res)
 * @param {Request} request
 * @param {object} [extraQuery] 動的ルートの値（/api/admin/[action] の action など）
 */
export async function runNodeHandler(handler, request, extraQuery = {}) {
  const url = new URL(request.url);
  const parsed = await parseBody(request);
  if (!parsed.ok) {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }

  const req = {
    method: request.method,
    url: url.pathname + url.search,
    headers: trustedHeaders(request),
    query: { ...queryObject(url.searchParams), ...extraQuery },
    body: parsed.body,
  };

  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const headers = new Headers();
  let statusCode = 200;
  let finished = false;

  const finish = (payload) => {
    if (finished) return;
    finished = true;
    const status = statusCode;
    // 204/304 は本文を持てない
    const body = (status === 204 || status === 304 || request.method === 'HEAD') ? null : payload;
    resolveDone(new Response(body ?? null, { status, headers }));
  };

  const res = {
    get statusCode() { return statusCode; },
    set statusCode(v) { statusCode = Number(v) || 200; },
    get headersSent() { return finished; },
    status(code) { statusCode = Number(code) || 200; return res; },
    setHeader(name, value) {
      if (Array.isArray(value)) {
        headers.delete(name);
        for (const v of value) headers.append(name, String(v));
      } else {
        headers.set(name, String(value));
      }
      return res;
    },
    getHeader(name) { return headers.get(name) ?? undefined; },
    removeHeader(name) { headers.delete(name); },
    json(obj) {
      if (!headers.has('content-type')) headers.set('content-type', 'application/json; charset=utf-8');
      finish(JSON.stringify(obj));
      return res;
    },
    send(data) {
      if (data === undefined || data === null) { finish(null); return res; }
      if (typeof data === 'object' && !(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) {
        return res.json(data);
      }
      if (typeof data === 'string' && !headers.has('content-type')) headers.set('content-type', 'text/html; charset=utf-8');
      finish(data);
      return res;
    },
    end(data) { finish(data ?? null); return res; },
  };

  try {
    await Promise.race([handler(req, res), done]);
  } catch (e) {
    console.error(`[api] ${request.method} ${url.pathname} 例外: ${e && e.stack || e}`);
    if (!finished) {
      statusCode = 500;
      headers.set('content-type', 'application/json; charset=utf-8');
      headers.set('cache-control', 'no-store');
      finish(JSON.stringify({ error: 'Internal Server Error' }));
    }
  }
  if (!finished) {
    // 応答を返さずに終わったハンドラ（Vercel では時間切れになる）
    console.error(`[api] ${request.method} ${url.pathname} が応答を返しませんでした`);
    statusCode = 500;
    headers.set('content-type', 'application/json; charset=utf-8');
    headers.set('cache-control', 'no-store');
    finish(JSON.stringify({ error: 'Internal Server Error' }));
  }
  return done;
}
