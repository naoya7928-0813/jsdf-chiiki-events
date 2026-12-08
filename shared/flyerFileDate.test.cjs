'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { flyerFileDate, shouldOcrDatedFlyer } = require('./flyerFileDate.cjs');

test('ファイル名の和暦日付を読む（神奈川の「kawa8.12.1.jpg」形式も）', () => {
  assert.equal(flyerFileDate('https://www.mod.go.jp/pco/kanagawa/mado/kawasaki/kawa8.12.1.jpg'), '2026-12-01');
  assert.equal(flyerFileDate('https://www.mod.go.jp/pco/kanagawa/mado/sagami/saga8.11.13.jpg'), '2026-11-13');
  assert.equal(flyerFileDate('https://www.mod.go.jp/pco/kanagawa/mado/kamiooka/kami8.11.26-1.jpg'), '2026-11-26');
  assert.equal(flyerFileDate('https://example.jp/a/R8.12.15setsumeikai.pdf'), '2026-12-15');
  assert.equal(flyerFileDate('https://example.jp/a/8.12.15_fair.pdf'), '2026-12-15');
  assert.equal(flyerFileDate('https://example.jp/a/event.jpg'), null);
});

test('最近の掲載日・先の開催日は読み、古いチラシは読まない', () => {
  assert.equal(shouldOcrDatedFlyer('2026-12-01', '2026-12-07'), true);  // 掲載日（12/15 の説明会）
  assert.equal(shouldOcrDatedFlyer('2026-11-13', '2026-12-07'), true);  // 掲載日（2/23 のガイダンス）
  assert.equal(shouldOcrDatedFlyer('2027-01-16', '2026-12-07'), true);  // 開催日
  assert.equal(shouldOcrDatedFlyer('2026-09-01', '2026-12-07'), false); // 3か月前
  assert.equal(shouldOcrDatedFlyer('2023-05-29', '2026-12-07'), false);
});
