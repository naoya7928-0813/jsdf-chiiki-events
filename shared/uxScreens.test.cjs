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
  for (const label of ['広さ比較', '周辺検索', '通知']) assert.match(src, new RegExp(`<span style=\\{headerBtnLabel\\}>${label}</span>`));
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
