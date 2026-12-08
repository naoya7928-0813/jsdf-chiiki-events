'use strict';
/**
 * チラシのファイル名に入った和暦の日付（「R8.12.15.pdf」「kawa8.12.1.jpg」）を読み、OCR するかを決める（純粋）。
 *
 * ファイル名の日付は地本によって意味が違う:
 *  - 開催日（「R8.12.15setsumeikai.pdf」）
 *  - 掲載日（神奈川の事務所ページ「kawa8.12.1.jpg」＝令和8年12月1日に載せた 12/15 の説明会のチラシ）
 * 以前は「ファイル名の日付が過去なら古いチラシ」として読まず、さらに「kawa8.12.1」のように
 * 英字の後ろに続く日付を読めなかったため、神奈川の事務所チラシを1枚も読んでいなかった
 * （2026-12-07 に神奈川が11月下旬からずっと0件だったのを確認。7件の未来のイベントを取りこぼしていた）。
 * 掲載日の可能性があるので、最近（RECENT_POST_DAYS 日以内）の日付なら読む。同じ画像は
 * assetCache（中身のハッシュ）で OCR が一度きりなので、繰り返し巡回しても負担は増えない。
 */
const RECENT_POST_DAYS = 60;

/** @returns {string|null} YYYY-MM-DD（令和の年。読めなければ null） */
function flyerFileDate(url) {
  const name = String(url || '').split(/[?#]/)[0].split('/').pop() || '';
  const m = name.match(/(?:^|[_\-a-z])R?(\d{1,2})\.(\d{1,2})\.(\d{1,2})(?=[-_.a-z]|$)/i);
  if (!m) return null;
  const y = 2018 + Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (Number(m[1]) < 1 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** ファイル名の日付が「まだ先」か「最近」なら読む。それより古いものは過去のチラシとして読まない */
function shouldOcrDatedFlyer(dateStr, todayStr, recentDays = RECENT_POST_DAYS) {
  if (!dateStr || !todayStr) return false;
  const diff = (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${dateStr}T00:00:00Z`)) / 86400000;
  return diff <= recentDays;
}

module.exports = { flyerFileDate, shouldOcrDatedFlyer, RECENT_POST_DAYS };
