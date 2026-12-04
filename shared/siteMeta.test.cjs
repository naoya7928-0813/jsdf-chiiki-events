'use strict';
// shared/siteMeta.cjs と index.html・App.jsx のトップページのタイトル・説明文が食い違わないこと（2026-12-05）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SITE_NAME, HOME_TITLE, HOME_DESCRIPTION } = require('./siteMeta.cjs');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('index.html の title・description・OG・WebSite 名が siteMeta と一致する', () => {
  const html = read('index.html');
  assert.ok(html.includes(`<title>${HOME_TITLE}</title>`));
  assert.ok(html.includes(`<meta name="description" content="${HOME_DESCRIPTION}" />`));
  assert.ok(html.includes(`<meta property="og:title" content="${HOME_TITLE}" />`));
  assert.ok(html.includes(`"name": "${SITE_NAME}"`));
});

test('App.jsx は描画後のタイトルに siteMeta の値とイベント個別ページと同じ関数を使う（直書きしない）', () => {
  const app = read('src/App.jsx');
  assert.ok(app.includes('HOME_TITLE'));
  assert.ok(app.includes('eventTitleTag('));
  assert.ok(!app.includes("'地本イベントナビ（非公式）'"));
});

test('タイトルは検索結果で切れにくい長さ・【非公式】入り', () => {
  assert.ok(HOME_TITLE.length <= 36, HOME_TITLE.length);
  assert.ok(HOME_TITLE.startsWith(SITE_NAME));
  assert.ok(HOME_TITLE.includes('【非公式】'));
  assert.ok(HOME_DESCRIPTION.length <= 120, HOME_DESCRIPTION.length);
});
