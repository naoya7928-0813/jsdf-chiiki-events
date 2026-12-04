'use strict';
// scraper/parsers/nagasaki.js のテスト（場所の欄と申込の要否を分ける。2026-12-05）
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
// cheerio はスクレイパー側にだけ入っている。未インストールの環境（deploy.yml のルート npm ci のみ）ではスキップ
let cheerio = null;
try { cheerio = require(require.resolve('cheerio', { paths: [path.join(__dirname, '../scraper')] })); } catch { /* 未インストール */ }
const skip = cheerio ? false : 'cheerio 未インストール（scraper の依存が必要）';

const y = new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear() + 1;
const reiwa = y - 2018;
const page = `<h3 class="title_bg_blue">令和${reiwa}年12月イベント一覧</h3>
<div class="table_defa"><table>
<tr><th>12月5日(土)</th><td class="td01"><a>NAGASAKIしごとみらい博${y}</a></td><td>時間／10:00～16:00 場所／出島メッセ長崎2F コンベンションホール事前申し込み不要</td></tr>
<tr><th>12月12日(土)</th><td class="td01"><a>こどもシゴト博${y}in長崎</a></td><td>時間／10:00～15:00 場所／長崎松が枝国際ターミナル イベントホール事前申し込み必要</td></tr>
<tr><th>12月13日(日)</th><td class="td01"><a>雲仙市産業まつり</a></td><td>場所／JA全農ながさき県南畜産市場（雲仙市吾妻町）</td></tr>
</table></div>`;

test('長崎: 場所の欄の末尾の申込の要否を会場名から外し、備考とタグへ回す', { skip }, () => {
  const { parseNagasaki } = require('../scraper/parsers/nagasaki');
  const evs = parseNagasaki(cheerio.load(page));
  assert.equal(evs.length, 3);
  assert.equal(evs[0].place, '出島メッセ長崎2F コンベンションホール');
  assert.equal(evs[0].notes, '事前申し込み不要');
  assert.notEqual(evs[0].tag, '要予約');
  assert.equal(evs[1].place, '長崎松が枝国際ターミナル イベントホール');
  assert.equal(evs[1].notes, '事前申し込み必要');
  assert.equal(evs[1].tag, '要予約');
  assert.equal(evs[2].place, 'JA全農ながさき県南畜産市場（雲仙市吾妻町）');
  assert.equal(evs[2].notes, null);
});
