'use strict';
// 配信ヘッダー（セキュリティ・キャッシュ・CORS）の唯一の出どころは vercel.json の headers。
// Cloudflare へ移したとき（2026-12-19）に二重管理にしないため、同じ定義から
//   - 静的ファイル用の dist/_headers（scripts/prepare-cloudflare.mjs が書き出す）
//   - Worker が作る応答（API・イベント個別ページ）に付けるヘッダー（cloudflare/worker.js）
// の両方を作る。vercel.json を直せば両方に反映される（shared/hostHeaders.test.cjs が突き合わせる）。
//
// vercel.json の source は path-to-regexp の書き方。ここで使っているのは
// 「/固定のパス」と「(.*)＝以降すべて」だけなので、それ以外の書き方は例外にして気付けるようにする。

function assertSupported(source) {
  const rest = String(source).replace(/\(\.\*\)/g, '');
  if (/[(){}[\]?+:*]/.test(rest)) {
    throw new Error(`vercel.json の headers.source に未対応の書き方があります: ${source}`);
  }
}

/** vercel.json の source → 正規表現 */
function sourceToRegExp(source) {
  assertSupported(source);
  const parts = String(source).split('(.*)').map(p => p.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`);
}

/** vercel.json の source → _headers のパス（(.*) は *） */
function sourceToHeadersPath(source) {
  assertSupported(source);
  return String(source).replace(/\(\.\*\)/g, '*');
}

/**
 * パスに当てはまるヘッダーを返す（後に書いた規則が同じ名前を上書きする＝Vercel と同じ）。
 * @param {Array<{source:string, headers:Array<{key:string,value:string}>}>} rules
 * @param {string} pathname
 * @returns {Array<[string,string]>}
 */
function headersForPath(rules, pathname) {
  const out = new Map();
  for (const r of rules || []) {
    if (!sourceToRegExp(r.source).test(pathname)) continue;
    for (const h of r.headers || []) out.set(h.key.toLowerCase(), [h.key, h.value]);
  }
  return [...out.values()];
}

/**
 * Cloudflare の _headers ファイルの本文を作る。
 * _headers は当てはまる規則をすべて重ねるので、同じヘッダー名が複数の規則に出ると値がつながってしまう。
 * vercel.json の規則どうしで同じ名前が重ならないことをここで確かめる。
 */
function buildHeadersFile(rules) {
  const lines = ['# 自動生成（scripts/prepare-cloudflare.mjs）。vercel.json の headers から作る。直接編集しない', ''];
  for (const r of rules || []) {
    lines.push(sourceToHeadersPath(r.source));
    for (const h of r.headers || []) {
      if (/[\r\n]/.test(h.value)) throw new Error(`ヘッダー値に改行があります: ${h.key}`);
      lines.push(`  ${h.key}: ${h.value}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** 同じパスに同名ヘッダーが二重に付く組み合わせ（_headers では値が連結されてしまう） */
function overlappingHeaderNames(rules) {
  const problems = [];
  const list = rules || [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      // どちらかがもう一方を含む（片方が /(.*)）ときだけ重なりうる
      const ra = sourceToRegExp(a.source), rb = sourceToRegExp(b.source);
      const sample = (s) => String(s).replace(/\(\.\*\)/g, 'x');
      if (!(ra.test(sample(b.source)) || rb.test(sample(a.source)))) continue;
      const names = new Set((a.headers || []).map(h => h.key.toLowerCase()));
      for (const h of b.headers || []) {
        if (names.has(h.key.toLowerCase())) problems.push(`${a.source} と ${b.source} の ${h.key}`);
      }
    }
  }
  return problems;
}

module.exports = { sourceToRegExp, sourceToHeadersPath, headersForPath, buildHeadersFile, overlappingHeaderNames };
