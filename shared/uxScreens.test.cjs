'use strict';
/**
 * 画面の使い勝手の修正（2026-12-06）が戻らないことを、画面のソースで確かめる。
 * 見た目そのものはスクリーンショットで確認済み。ここでは「戻すと困る作り」だけを固定する。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('一覧の件数は普段の一覧に並ぶもの（終了済みはお気に入りだけ）で数える', () => {
  const src = read('src/components/ListScreen.jsx');
  assert.match(src, /const isListedByDefault = useCallback\(\s*\(ev\) => !ev\.ended \|\| \(favorites\?\.has\(ev\.id\) \?\? false\)/);
  assert.match(src, /<FilterBar\s+events=\{listedByDefault\}\s+endedCount=\{endedCount\}/);
  // 地域タブ・都道府県タブ・自分の都道府県・0件の案内も同じ数え方
  assert.match(src, /const cnt = \(listedEvents\[p\.id\] \?\? \[\]\)\.length;/);
  assert.match(src, /listedEvents\[myPref\]/);
  assert.match(src, /<EmptyState[\s\S]{0,400}events=\{listedEvents\}/);
});

test('一覧の見出しはデータの更新時刻を出す（画面が問い合わせた時刻ではなく）', () => {
  const src = read('src/components/ListScreen.jsx');
  assert.match(src, /`データ更新 \$\{updatedLabel\}`/);
});

test('詳細画面: 下部の固定ボタンは主ボタン＋小さい2つ、見出しはスクロールで縮む', () => {
  const src = read('src/components/DetailScreen.jsx');
  assert.match(src, /<span>予定に追加<\/span>/);
  assert.match(src, /<span>共有<\/span>/);
  assert.doesNotMatch(src, /secondaryActions/, '下部にカレンダー・共有のボタン列を固定で並べない');
  assert.match(src, /onScroll=\{onBodyScroll\}/);
  assert.match(src, /setCompact\(prev => \(prev \? y > 8 : y > 48\)\)/);
  // 開催場所 → アクセス → 天気 の順
  const place = src.indexOf('<SectionTitle>開催場所</SectionTitle>');
  const access = src.indexOf('<AccessGuide ev={ev}');
  const weather = src.indexOf('<WeatherCard event={ev}');
  assert.ok(place > 0 && place < access && access < weather, '開催場所 → アクセス → 天気 の順に並べる');
  // 申請済みのボタンには文字を添える
  assert.match(src, /\{isApplied \? '申請済み' : '申請済みにする'\}/);
});

test('画像の表示を始めるまでは「（現在準備中）」の枠を出さない', () => {
  const src = read('src/components/EventImages.jsx');
  assert.match(src, /d\.state === 'hidden' \|\| d\.state === 'preparing'\) return null/);
});

test('通知画面から通知の設定へ移れる（押せない文字にしない）', () => {
  const src = read('src/components/NotificationScreen.jsx');
  assert.match(src, />\s*通知をオンにする\s*</);
  assert.match(src, />\s*通知の設定\s*</);
  assert.doesNotMatch(src, /通知設定は<br \/>設定画面から/);
  assert.match(read('src/App.jsx'), /pushSubscribed=\{pushSubscribed\}\s+onOpenSettings=\{\(\) => setScreen\('settings'\)\}/);
});

test('ホーム右上のボタンには短い名前を添える', () => {
  const src = read('src/components/HomeScreen.jsx');
  for (const label of ['広さ比較', '窓口検索', '通知']) assert.match(src, new RegExp(`<span style=\\{headerBtnLabel\\}>${label}</span>`));
  assert.match(read('src/components/ListScreen.jsx'), /\{applied\?\.has\(ev\.id\) \? '申請済' : '未申請'\}<\/span>/);
});

test('低優先度の修正（2026-12-06）: 地図の注記・お気に入りの一覧ボタン・横スクロールの端・開催時間', () => {
  const detail = read('src/components/DetailScreen.jsx');
  assert.match(detail, /isApproximateMapPlace\(ev\)/);
  assert.match(detail, /会場の正確な位置ではありません/);
  assert.match(detail, />開催時間</);
  assert.doesNotMatch(detail, />TIME</);
  const fav = read('src/components/FavoritesScreen.jsx');
  assert.match(fav, /<EmptyState [^>]*onOpenList=\{onOpenList\}/);
  assert.match(fav, /イベント一覧を見る/);
  assert.match(read('src/main.jsx'), /installHScrollFade\(\);/);
  const css = read('src/globalStyles.js');
  for (const k of ['both', 'left', 'none']) assert.match(css, new RegExp(`\\.jsdf-hscroll\\[data-fade="${k}"\\]`));
});

test('ユーザー目線の改善（2026-12-06 第3弾）: 窓口検索・本日終了・今週末・自動読み込み・PCの先頭表示・注意書き・地図・英字見出し', () => {
  // 窓口検索から近くのイベントへ（現在地はメモリで受け渡すだけ）
  const modal = read('src/components/NearbyOfficesModal.jsx');
  assert.match(modal, /窓口検索/);
  assert.match(modal, /近くで開かれるイベントを見る/);
  assert.doesNotMatch(read('src/utils/nearHandoff.js'), /localStorage|sessionStorage|fetch\(/);
  // 終了時刻を過ぎたら「本日終了」で後ろへ
  const list = read('src/components/ListScreen.jsx');
  assert.match(list, /isFinishedToday\(ev, now\)/);
  assert.match(list, />\s*本日終了\s*</);
  // ホームの今週末（判定は一覧・個別ページと共通）
  const home = read('src/components/HomeScreen.jsx');
  assert.match(home, /isWeekendEvent\(ev, today\)/);
  assert.match(home, /今週末のイベント/);
  // 自動更新の名前
  const settings = read('src/components/SettingsScreen.jsx');
  assert.match(settings, /最新の情報を自動で読み込む/);
  assert.doesNotMatch(settings, /5分ごとの自動更新/);
  // PC の2ペイン: 先頭のイベントを表示するが、閲覧数には数えない
  assert.match(read('src/App.jsx'), /preview=\{!detailEvent\}/);
  assert.match(read('src/components/DetailScreen.jsx'), /if \(!preview\) recordView/);
  // 注意書きは常に1行（初回だけ全文の既読フラグは使わない）
  assert.doesNotMatch(list, /jsdf-notice-read/);
  // 地図の下の重複ボタンを出さない
  assert.doesNotMatch(read('src/components/DetailScreen.jsx'), />\s*\{ICO\.extLink\([^)]*\)\} Google Maps で開く/);
  // 英字の見出しを出さない
  for (const [f, re] of [
    ['src/components/ListScreen.jsx', />EVENTS</], ['src/components/FavoritesScreen.jsx', />FAVORITES</],
    ['src/components/SettingsScreen.jsx', />SETTINGS</], ['src/components/HomeScreen.jsx', /Main Page/],
    ['src/components/NotificationScreen.jsx', /subtitle="NOTIFICATIONS"/], ['src/components/RegionScreen.jsx', /subtitle="REGION"/],
    ['src/components/ConsentGate.jsx', /BEFORE YOU START|TERMS UPDATED/], ['src/components/LegalScreen.jsx', /TERMS OF SERVICE|PRIVACY POLICY/],
    ['src/components/ReportScreen.jsx', /subtitle="REPORT"/],
  ]) assert.doesNotMatch(read(f), re, f);
});

test('ホーム右上のボタンはアイコンと文字の間を空ける（2026-12-06 利用者の指摘）', () => {
  const src = read('src/components/HomeScreen.jsx');
  const m = src.match(/const headerBtn = \{[\s\S]*?gap: (\d+)/);
  assert.ok(m && Number(m[1]) >= 5, 'gap は 5px 以上');
});

test('公開アプリ・運営画面とも新しい版に切り替わったら読み直す（2026-12-07 ホーム画面アプリに反映されないと報告）', () => {
  assert.match(read('src/main.jsx'), /reloadOnServiceWorkerUpdate\(\)/);
  assert.match(read('src/admin-entry.jsx'), /reloadOnServiceWorkerUpdate\(\{/);
  const sw = read('src/utils/swUpdate.js');
  // 裏にいる間の切り替わりは、次に画面へ戻ったときに読み直す
  assert.match(sw, /if \(hidden\) \{ pendingReload = true; return; \}/);
  // 保存していない入力があるときは自動で読み直さない（運営画面の編集途中）
  assert.equal((sw.match(/!hasUnsavedInput\(\)/g) || []).length, 2);
  assert.match(read('src/components/AdminScreen.jsx'), /useUnsavedInput\(hasUnsaved\)/);
  // 公開アプリの不具合報告の書きかけも守る
  assert.match(read('src/components/ReportScreen.jsx'), /useUnsavedInput\(status !== 'done'/);
  // 画面を閉じたら印を外す（unmount で解除）
  assert.match(read('src/utils/unsavedGuard.js'), /return \(\) => \{ sources\.delete\(token\); \};/);
});

test('イベント詳細には広さくらべを出さない（ホームの「広さ比較」からだけ開く。2026-12-11）', () => {
  const fs = require('fs');
  const path = require('path');
  const detail = fs.readFileSync(path.join(__dirname, '../src/components/DetailScreen.jsx'), 'utf8');
  assert.doesNotMatch(detail, /import SizeCompare|<SizeCompare\b/);
  const modal = fs.readFileSync(path.join(__dirname, '../src/components/SizeCompareModal.jsx'), 'utf8');
  assert.match(modal, /<SizeCompare\b/);
});
