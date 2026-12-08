#!/usr/bin/env node
'use strict';

// scraper/.env から環境変数を読み込む（SITE_URL, NOTIFY_SECRET）
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

/**
 * 自衛隊地本イベント情報スクレイパー
 *
 * 使い方:
 *   node scraper/index.js          # 実際のサイトからスクレイピング
 *   node scraper/index.js --mock   # モックデータを出力（HTTPアクセスなし）
 *
 * 出力: public/data/events.json
 */

const path      = require('path');
const fs        = require('fs');
const fsp       = fs.promises;
const crypto    = require('crypto');
const os        = require('os');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const iconv     = require('iconv-lite');
const cheerio   = require('cheerio');

const assetCache  = require('./lib/assetCache');
const { normalizeUrl, isAssetUrl, isPdfUrl } = require('./lib/normalizeUrl');
const { sortByPriority } = require('./lib/priority');
const { planOfficeAssets } = require('./lib/officeAssetQueue');
const { readOfficeSnapshot } = require('./lib/officePageSnapshot');
const { markDuplicates }  = require('./lib/dedup');
const { extractAssets }   = require('./lib/extractAssets');
const { findEventLinks }  = require('./lib/exploreLinks');
const { buildOfficePages, orderOfficePages, crawlOfficePages } = require('./lib/officeCrawl');
const officeEventSources = require('./config/office-event-sources.json');
const { createYearContext, isActivityReport, isReportBlock, followingText, weekdayConflict } = require('./lib/officeHtmlContext');
// OCRテキストからの日付抽出（表記ゆれ吸収。parseTextToEvent / parseOcrDate 共通）
const { parseDateFromText, toJpDateString } = require('./lib/ocrDate');
const llmClient = require('./lib/llmClient');
const llmCache  = require('./lib/llmCache');
const { OCR_PIPELINE_VERSION, needsLocalReocr, looksMisread } = require('./lib/ocrRefresh');
const {
  decideRecheck, mergeRecheck, isPublishable, titleIssues,
} = require('../shared/llmExtract.cjs');
// OCR モデルIDの実行時解決（プロバイダ側の廃止に自動追従）
const { OcrModelResolver, isModelGoneError, discoverGroqModel, discoverGeminiModel } = require('./lib/ocrModel');
const geocode             = require('./lib/geocode');
// 募集案内所イベントのタイトル整形・非イベント判定（フロント/スクリプトと共通）
const { officeIsJunk, cleanOfficeTitle, cleanOfficePlace, stripTrailingCta, officeAnchorDateMismatch } = require('../shared/officeTitle.cjs');
// 配信スロットに間に合わせる打ち切り（カットオフ）と、実行ごとの開始位置ずらし
const { resolveDeadline, rotationOffset, keysNeedingCarryOver } = require('../shared/scrapeDeadline.cjs');
const parserHealth = require('../shared/parserHealth.cjs');
// イベントIDの引き継ぎ（取得経路・表記ゆれで ID＝個別ページの URL が変わるのを防ぐ）
const { carryOverEventIds } = require('../shared/eventIdContinuity.cjs');
// イベント名の品質管理（検証済み修正・整形・junk判定・年ズレ判定・重複統合）。最終出力の防御に使う
const { flyerFileDate, shouldOcrDatedFlyer } = require('../shared/flyerFileDate.cjs');
const { applyVerifiedOverrides, cleanEventTitle, cleanEventTitleWithPlace, cleanPlaceText, splitPlaceAddress, cleanTimeText, cleanDeadlineText, isJunkOrStubTitle, isSuspiciousTitle, isStaleDatedEvent, dedupEvents, isArchivableEvent, safeUrl, isNonEventDocument, suspiciousFutureDate, isLikelySameEvent } = require('../shared/titleQuality.cjs');
const eventRegression = require('../shared/eventRegression.cjs');
const { isCountableEvent } = require('../shared/dataQuality.cjs');
// 受付終了/中止の状態判定・締切日解決（誤判定防止つき。shared/eventStatus.cjs）
const eventStatus = require('../shared/eventStatus.cjs');

// 公式サイトへは当サイトを名乗った普通のブラウザで取得する（ボット検知の回避はしない。lib/accessPolicy.js）
const { chromium } = require('playwright');
const { USER_AGENT, launchArgs, createScraperContext } = require('./lib/accessPolicy');

const { parseKanagawa }      = require('./parsers/kanagawa');
const { parseTokyo }         = require('./parsers/tokyo');
const { parseSaitama }       = require('./parsers/saitama');
const { parseGunma }         = require('./parsers/gunma');
const { parseIbaraki, parseIbarakiSetsumeikai } = require('./parsers/ibaraki');
const { parseChiba }         = require('./parsers/chiba');
const { parseTochigiImages } = require('./parsers/tochigi');
// 北海道地本
const { parseSapporoPage }   = require('./parsers/sapporo');
const { parseAsahikawa }     = require('./parsers/asahikawa');
const { parseObihiro }       = require('./parsers/obihiro');
const { parseHakodate }      = require('./parsers/hakodate');
// 東北地本
const { parseMiyagi }        = require('./parsers/miyagi');
const { parseAomori }        = require('./parsers/aomori');
const { parseIwate }         = require('./parsers/iwate');
const { parseYamagata }      = require('./parsers/yamagata');
const { parseFukushima }     = require('./parsers/fukushima');
const { parseAkita }         = require('./parsers/akita');
// 中部地本
const { parseNiigata }       = require('./parsers/niigata');
const { parseIshikawa }      = require('./parsers/ishikawa');
const { parseFukui }         = require('./parsers/fukui');
const { parseYamanashi }     = require('./parsers/yamanashi');
const { parseGifu }          = require('./parsers/gifu');
const { parseAichi, parseAichiDetail } = require('./parsers/aichi');
const { parseShizuoka }      = require('./parsers/shizuoka');
const { parseToyamaImages }  = require('./parsers/toyama');
const { parseNagano }        = require('./parsers/nagano');
// 近畿地本
const { parseKyoto, parseKyotoSetsumeikai }   = require('./parsers/kyoto');
const { parseOsaka, parseOsakaSession }       = require('./parsers/osaka');
const { parseHyogoEvents, parseHyogoSetsumeikai } = require('./parsers/hyogo');
const { mergeHyogoOcr } = require('./lib/hyogoMerge');
const { parseMiePost,      parseMiePostUrls }      = require('./parsers/mie');
const { parseShigaPost,    parseShigaPostUrls }    = require('./parsers/shiga');
const { parseNaraPost,     parseNaraPostUrls }     = require('./parsers/nara');
const { parseWakayamaPost, parseWakayamaPostUrls } = require('./parsers/wakayama');
// 四国地本
const { parseEhime }     = require('./parsers/ehime');
const { parseKagawa }    = require('./parsers/kagawa');
const { parseKochi }     = require('./parsers/kochi');
const { parseTokushima } = require('./parsers/tokushima');
const { isProcurementSource } = require('../shared/procurement.cjs');
const { isExamResultSource, isExamResultEvent } = require('../shared/examResult.cjs');
// 調達資料・合格者発表はイベントではない。リンク探索・チラシ取得の前に除外して OCR を使わない
const isExcludedSource = (src) => isProcurementSource(src) || isExamResultSource(src);
// 中国地本
const { parseTottori }   = require('./parsers/tottori');
const { parseShimane }   = require('./parsers/shimane');
const { parseOkayama }   = require('./parsers/okayama');
const { parseHiroshima, parseHiroshimaDetail } = require('./parsers/hiroshima');
const { parseYamaguchi } = require('./parsers/yamaguchi');
// 九州・沖縄地本
const { parseFukuoka }   = require('./parsers/fukuoka');
const { parseSaga }      = require('./parsers/saga');
const { parseNagasaki }  = require('./parsers/nagasaki');
const { parseKumamoto }  = require('./parsers/kumamoto');
const { parseOita }      = require('./parsers/oita');
const { parseMiyazaki }  = require('./parsers/miyazaki');
const { parseKagoshima } = require('./parsers/kagoshima');
const { parseOkinawa }   = require('./parsers/okinawa');
const { toHalfWidth, reiwaToAD, reiwaNum, resolveYearByWeekday, HEISEI_BASE, padTwo, isPast, guessCategory, guessTag, calcWeekday, titleHash, absPcoUrl, googleCalendarPageUrl } = require('./parsers/utils');

// ── 設定 ─────────────────────────────────────────────────────
const OUTPUT_PATH = path.join(__dirname, '../public/data/events.json');
const OFFICES_PATH = path.join(__dirname, '../public/data/offices.json');
// 検疫: 「疑わしい」タイトルのイベントを公開せず隔離する先（git コミット・管理者レビュー用）。
// 新種のゴミパターンがルール追加まで公開され続けた事故（2026-07-03 岩手）の再発防止。
const QUARANTINE_PATH = path.join(__dirname, '../data/events-quarantine.json');
// 段3（一次ソース再検査）の結果レポート。管理者が「何が自動で直ったか」を後から検証できるようにする
const LLM_RECHECK_PATH = path.join(__dirname, '../data/events-llm-recheck.json');
// Web Push ペイロード（git管理外）。スクレイパーは書き出しのみ行い、送信は
// scrape.yml の「CDN 伝播待機」後のステップが行う（Issue #16: デプロイ前に通知が
// 届くと、タップ時にまだ旧データが表示される問題の解消）。
const PUSH_PAYLOAD_PATH = path.join(__dirname, 'push-payload.json');
// 過去イベントの恒久ログ（events.json は終了7日で削除するため、退避先として git 管理でコミット）。
// 運営サイトの「過去イベント」から終了後もずっと閲覧できるようにする。
// 恒久アーカイブは **public/ の外** に置く。public/data/ に置くと静的配信されて
// 誰でも全履歴を取得できてしまい、「公開サイトは1週間・運営は蓄積」という
// 保存方針が成り立たない。運営APIはファイルシステムから読む。
const ARCHIVE_PATH = path.join(__dirname, '../data/events-archive.json');
// 検疫の履歴（追記専用 JSONL。public/ の外＝公開サイトからは配信しない）。
// events-quarantine.json は「今回の検疫状態」で毎回全置換されるため、いつ何を隔離・解除したかはこちらに残す。
const QUARANTINE_HISTORY_PATH = path.join(__dirname, '../data/events-quarantine-history.jsonl');
// 前回値との比較結果（前回値を保護した項目・0件化した地本・消失イベント）。CI のサマリが読む（コミットしない）
const REGRESSION_REPORT_PATH = path.join(__dirname, 'regression-report.json');
// 前回値の引き継ぎが連続している項目の状態（{"<id>|<field>": {count, since, last}}）。次回実行へ持ち越すためコミットする。
const FIELD_CARRY_STATE_PATH = path.join(__dirname, '../data/field-carry-state.json');
// 保持設定（環境変数で調整可）。既定: 開催日が約2年以内、かつ最大2万件。
// 運営のアーカイブは期限で切らずに蓄積する（収集したデータを残すのが目的）。
// ARCHIVE_RETENTION_DAYS を明示的に設定した場合だけ、その日数より古いものを落とす。
const ARCHIVE_RETENTION_DAYS = Number.parseInt(process.env.ARCHIVE_RETENTION_DAYS || '', 10) || 0; // 0 = 無期限
// 件数上限はファイルの暴走を防ぐ安全弁。年 3000 件程度の増加を想定し十分な余裕を取る。
const ARCHIVE_MAX = Number.parseInt(process.env.ARCHIVE_MAX || '', 10) || 200000;

const URLS = {
  // 北海道地本（札幌は複数サブページ）
  sapporo_station:  'https://www.mod.go.jp/pco/sapporo/event_station.html',
  sapporo_naval:    'https://www.mod.go.jp/pco/sapporo/event_naval.html',
  sapporo_concert:  'https://www.mod.go.jp/pco/sapporo/event_concert.html',
  sapporo_other:    'https://www.mod.go.jp/pco/sapporo/event_other.html',
  asahikawa:        'https://www.mod.go.jp/pco/asahikawa/event.html',
  obihiro:          'https://www.mod.go.jp/pco/obihiro/topics_event.html',
  hakodate:         'https://www.mod.go.jp/pco/hakodate/publicity/',
  // 東北地本
  // /pco/miyagi/ は <meta refresh> の転送用ページ。本物のトップを直接開く（転送の待ちと読み取りの競合を避ける）
  miyagi:           'https://www.mod.go.jp/pco/miyagi/miyagitop/index.html',
  aomori:           'https://www.mod.go.jp/pco/aomori/',
  iwate:            'https://www.mod.go.jp/pco/iwate/event/index.html',
  yamagata:         'https://www.mod.go.jp/pco/yamagata/event/event.html',
  fukushima:        'https://www.mod.go.jp/pco/fukushima/pr/event.html',
  akita_ical1:      'https://calendar.google.com/calendar/ical/3n2esbei0vm8qte2chsohavldc%40group.calendar.google.com/public/basic.ics',
  akita_ical2:      'https://calendar.google.com/calendar/ical/fnqjg3qoglr6iorbinvgjban7k%40group.calendar.google.com/public/basic.ics',
  // 関東地本
  kanagawa:  'https://www.mod.go.jp/pco/kanagawa/kouho/event/event.html',
  tokyo:     'https://www.mod.go.jp/pco/tokyo/event2/index.html',
  saitama:   'https://www.mod.go.jp/pco/saitama/event/',
  saitamaJobFair: 'https://www.mod.go.jp/pco/saitama/job-fair/',
  gunma:     'https://www.mod.go.jp/pco/gunma/event.html',
  tochigi:   'https://www.mod.go.jp/pco/tochigi/',
  ibaraki:   'https://www.mod.go.jp/pco/ibaraki/event.html',
  ibarakiSetsumeikai: 'https://www.mod.go.jp/pco/ibaraki/setsumeikai.html',
  chiba:     'https://www.mod.go.jp/pco/chiba/event.html',
  // 中部地本
  niigata:   'https://www.mod.go.jp/pco/niigata/HP/event-schedule.html',
  toyama:    'https://www.mod.go.jp/pco/toyama/content/04-event/04-event.html',
  ishikawa:  'https://www.mod.go.jp/pco/ishikawa/event29/index.html',
  fukui:     'https://www.mod.go.jp/pco/fukui/contents/9-event/9-event.html',
  yamanashi: 'https://www.mod.go.jp/pco/yamanashi/event.html',
  nagano:    'https://calendar.google.com/calendar/ical/naganopcohp%40gmail.com/public/basic.ics',
  gifu:      'https://www.mod.go.jp/pco/gifu/event/event.html',
  shizuoka:  'https://www.mod.go.jp/pco/sizuoka/event/index.html',
  aichi:     'https://www.mod.go.jp/pco/aichi/calendar.html',
  // 近畿地本
  mie:       'https://www.mod.go.jp/pco/mie/events-page/',
  shiga:     'https://www.mod.go.jp/pco/shiga/event-briefing/',
  kyoto:     'https://www.mod.go.jp/pco/kyoto/kouhoushitsu/index.html',
  kyotoSetsumeikai: 'https://www.mod.go.jp/pco/kyoto/boshuka/jieikan/setsumeikai.html',
  osaka:     'https://www.mod.go.jp/pco/osaka/experience/event.html',
  osakaSession: 'https://www.mod.go.jp/pco/osaka/recruit/session/menu.html',
  hyogo:     'https://www.mod.go.jp/pco/hyogo/',
  hyogoEvent: 'https://www.mod.go.jp/pco/hyogo/event/index.html',
  hyogoSetsumeikai: 'https://www.mod.go.jp/pco/hyogo/want/setumeikai.html',
  nara:      'https://www.mod.go.jp/pco/nara/events/',
  wakayama:  'https://www.mod.go.jp/pco/wakayama/category/event/',
  // 四国地本
  ehime:     'https://www.mod.go.jp/pco/ehime/event.html',
  kagawa:    'https://www.mod.go.jp/pco/kagawa/event.html',
  kochi:     'https://www.mod.go.jp/pco/kochi/event_info.html',
  tokushima: 'https://www.mod.go.jp/pco/tokushima/event.html',
  // 中国地本
  tottori:   'https://www.mod.go.jp/pco/tottori/content/02-event/event.html',
  shimane:   'https://www.mod.go.jp/pco/shimane/event/event.html',
  okayama:   'https://www.mod.go.jp/pco/okayama/iku/kohogyoumu.html',
  hiroshima: 'https://www.mod.go.jp/pco/hiroshima/events/',
  yamaguchi: 'https://www.mod.go.jp/pco/yamaguchi/event.html',
  // 九州・沖縄地本
  fukuoka:   'https://www.mod.go.jp/pco/fukuoka/event/index.html',
  saga:      'https://www.mod.go.jp/pco/saga/event/index.html',
  nagasaki:  'https://www.mod.go.jp/pco/nagasaki/event/index.html',
  kumamoto:  'https://www.mod.go.jp/pco/kumamoto/event/index.html',
  oita:      'https://www.mod.go.jp/pco/oita/03_event.html',
  miyazaki:  'https://www.mod.go.jp/pco/miyazaki/event.html',
  kagoshima: 'https://www.mod.go.jp/pco/kagoshima/event/index.html',
  okinawa:   'https://www.mod.go.jp/pco/okinawa/event.html',
};

// ページ間の待機時間（Cloudflare/レートリミット対策）
const BETWEEN_PAGES_MS = 10_000;

// ── OCR キャッシュ（lib/assetCache に委譲） ───────────────────
// ocr-cache.json は .gitignore 対象。GitHub Actions cache で永続化。
assetCache.load();
llmCache.load();

// ── モックデータ（--mock 時に使用） ───────────────────────────
const MOCK_DATA = {
  kanagawa: [
    { id: 'k-20260425-1', date: '2026-06-10', weekday: '土', title: '自衛官候補生 募集説明会', place: '横浜地域事務所', address: '横浜市中区山下町1-2', time: '13:30～15:30', category: '説明会', tag: '要予約', url: '', notes: '参加には事前予約が必要です。' },
    { id: 'k-20260429-1', date: '2026-06-15', weekday: '水・祝', title: '横須賀地方総監部 一般公開', place: '海上自衛隊 横須賀基地', address: '横須賀市西逸見町1丁目', time: '09:00～16:00', category: '一般公開', tag: '入場無料', url: '', notes: null },
    { id: 'k-20260505-1', date: '2026-06-20', weekday: '火・祝', title: '子ども自衛隊体験デー', place: '陸上自衛隊 武山駐屯地', address: '横須賀市御幸浜1-1', time: '10:00～15:00', category: '体験', tag: '家族向け', url: '', notes: null },
  ],
  tokyo: [
    { id: 't-20260426-1', date: '2026-06-11', weekday: '日', title: '自衛官候補生 採用試験説明会', place: '市ヶ谷駐屯地 厚生センター', address: '新宿区市谷本村町5-1', time: '10:00～12:00', category: '説明会', tag: '要予約', url: '', notes: null },
    { id: 't-20260502-1', date: '2026-06-25', weekday: '土', title: '練馬駐屯地 創立記念行事', place: '陸上自衛隊 練馬駐屯地', address: '練馬区北町4-1-1', time: '09:00～15:00', category: '記念行事', tag: '入場無料', url: '', notes: null },
  ],
  saitama: [
    { id: 's-20260519-1', pref: 'saitama', date: '2026-06-12', weekday: '火', title: '陸上自衛隊 朝霞駐屯地 見学会', place: '陸上自衛隊 朝霞駐屯地', address: '', time: '10:00～12:00', category: '見学', tag: '要予約', url: '', notes: null },
  ],
  gunma: [
    { id: 'gu-20260618-1', pref: 'gunma', date: '2026-06-18', weekday: '木', title: '陸上自衛隊 相馬原駐屯地 見学会', place: '相馬原駐屯地', address: '', time: '10:00～12:00', category: '見学', tag: '要予約', url: '', notes: null },
  ],
  tochigi:   [],
  ibaraki: [
    { id: 'ib-20260614-1', pref: 'ibaraki', date: '2026-06-14', weekday: '日', title: '土浦駐屯地 見学会', place: '陸上自衛隊 土浦駐屯地', address: '', time: '10:00～12:00', category: '見学', tag: '要予約', url: '', notes: null },
  ],
  chiba: [
    { id: 'cb-20260613-1', pref: 'chiba', date: '2026-06-13', weekday: '土', title: '習志野駐屯地 見学会', place: '陸上自衛隊 習志野駐屯地', address: '', time: '10:00～12:00', category: '見学', tag: '要予約', url: '', notes: null },
  ],
  sapporo:   [],
  asahikawa: [],
  obihiro:   [],
  hakodate:  [],
  miyagi:    [],
  aomori:    [],
  iwate:     [],
  yamagata:  [],
  fukushima: [],
  akita:     [],
  niigata:   [],
  toyama:    [],
  ishikawa:  [],
  fukui:     [],
  yamanashi: [],
  nagano:    [],
  gifu:      [],
  shizuoka:  [],
  aichi:     [],
  // 近畿地本
  mie:       [],
  shiga:     [],
  kyoto:     [],
  osaka:     [],
  hyogo:     [],
  nara:      [],
  wakayama:  [],
  // 四国地本
  ehime:     [],
  kagawa:    [],
  kochi:     [],
  tokushima: [],
  // 中国地本
  tottori:   [],
  shimane:   [],
  okayama:   [],
  hiroshima: [],
  yamaguchi: [],
  // 九州・沖縄地本
  fukuoka:   [],
  saga:      [],
  nagasaki:  [],
  kumamoto:  [],
  oita:      [],
  miyazaki:  [],
  kagoshima: [],
  okinawa:   [],
};

// ── OCR パイプライン共通ユーティリティ ─────────────────────────

// 2026-08-18 に apt ミラーのハングで定期実行が 130 分のジョブ上限に達し、
// スクレイプが 1 行も走らないまま通知スロットを 1 回落とした。ネットワーク
// 待ちは「必ず有限時間で諦める」ことを全経路の前提にする。
// 不正値（空文字・非数値）でも必ず有効なミリ秒に落とす。
// AbortSignal.timeout(NaN) は例外になり、全ダウンロードが死ぬ。
const DEFAULT_FETCH_TIMEOUT_MS = (() => {
  const n = Number.parseInt(process.env.FETCH_TIMEOUT_MS || '', 10);
  return Number.isFinite(n) && n > 0 ? n : 45_000;
})();

/**
 * fetch にタイムアウトを付ける。既定 45 秒。
 * AbortSignal.timeout は Node 18+ で利用可能（本番は Node 22）。
 * 呼び出し側で signal を明示している場合はそちらを優先する。
 */
function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  if (options.signal) return fetch(url, options);
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

/** ファイルバッファの SHA-256 ハッシュを返す（OCRキャッシュのキーに使用） */
function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * URL からファイルをダウンロードしてバッファ・ハッシュ・MIMEを返す。
 * 既存キャッシュの ETag / Last-Modified を使って条件付きGETを発行し、
 * 304 Not Modified なら実ダウンロードをスキップする。
 *
 * @returns {{ buf: Buffer|null, hash: string, mime: string, notModified: boolean }|null}
 */
async function downloadFile(url, { conditional = true } = {}) {
  const normUrl  = normalizeUrl(url);
  const existing = normUrl ? assetCache.getByUrl(normUrl) : null;

  const headers = {
    'User-Agent': USER_AGENT,
    'Referer':    'https://www.mod.go.jp/',
  };
  // OCR成功済みエントリのみ条件付きGET（未OCRなら必ず再ダウンロード）。
  // 例外: 旧ローカルOCRの誤読をこの実行で読み直す予定のもの（本体が要る）と、
  //       呼び出し側が本体を必要とする場合（conditional:false。段3再検査のキャッシュ未ヒット時）
  const useConditional = conditional && existing?.result && !willRefreshLegacyOcr(existing);
  if (useConditional && existing?.etag)               headers['If-None-Match']     = existing.etag;
  else if (useConditional && existing?.last_modified) headers['If-Modified-Since'] = existing.last_modified;

  try {
    // ダウンロードもタイムアウト必須（ハングしても必ず戻る）。
    // 官公庁サイトの数MB級 PDF が既定 45 秒に収まらず取りこぼす恐れがあるため、
    // ここだけ 90 秒に延ばす（無制限にはしない）。
    const res = await fetchWithTimeout(url, { headers }, 90_000);

    // 304 Not Modified → ファイル本体は取得不要
    if (res.status === 304 && existing?.content_sha256) {
      assetCache.touch(existing.content_sha256);
      console.log(`[DL] 304 Not Modified: ${url.split('/').pop()}`);
      return { buf: null, hash: existing.content_sha256, mime: existing.content_type || '', notModified: true };
    }

    if (!res.ok) { console.warn(`[DL] ${res.status}: ${url}`); return null; }

    const buf  = Buffer.from(await res.arrayBuffer());
    const hash = hashBuffer(buf);
    const mime = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();

    // レスポンスヘッダーをキャッシュに反映（次回の条件付きGET用）
    const meta = {
      asset_url:            url,
      normalized_asset_url: normUrl || url,
      content_type:         mime,
      content_length:       buf.length,
      etag:                 res.headers.get('etag')          || null,
      last_modified:        res.headers.get('last-modified') || null,
      last_checked_at:      new Date().toISOString(),
    };
    const cached = assetCache.getByHash(hash);
    if (cached) {
      assetCache.set(hash, { ...cached, ...meta });
    } else {
      assetCache.set(hash, meta);
    }

    return { buf, hash, mime, notModified: false };
  } catch (err) {
    console.warn(`[DL] ${url} → ${err.message}`);
    return null;
  }
}

// ── PDF テキスト直接抽出 ─────────────────────────────────────────
// 官公庁PDFはテキストレイヤーを持つことが多い。
// 十分なテキストが取れれば OCR API を呼ばずに済む。

let pdfParseLib = null;
function getPdfParse() {
  if (!pdfParseLib) {
    try { pdfParseLib = require('pdf-parse'); } catch { /* ライブラリ未インストール */ }
  }
  return pdfParseLib;
}

/**
 * PDF バッファから日本語テキストを抽出する。
 * pdf-parse v2（クラスAPI）と v1（関数API）の両方に対応する。
 * ※ v2 をv1の関数形式で呼ぶと常に例外→null となり、テキスト層のある
 *    官公庁PDFまで毎回 OCR API に流れてクォータを浪費するので注意。
 * @returns {string|null} 抽出テキスト（日本語文字が20字未満なら null）
 */
async function extractPdfText(buf) {
  const lib = getPdfParse();
  if (!lib) return null;
  try {
    let text = '';
    if (typeof lib.PDFParse === 'function') {
      // pdf-parse v2: クラスAPI
      const parser = new lib.PDFParse({ data: new Uint8Array(buf) });
      try {
        const result = await parser.getText({ first: 3 }); // 先頭3ページで十分
        text = (result.text || '').trim();
      } finally {
        await parser.destroy?.();
      }
    } else {
      // pdf-parse v1: 関数API
      const data = await lib(buf, { max: 3 });
      text = (data.text || '').trim();
    }
    const jpCount = (text.match(/[぀-鿿＀-￯]/g) || []).length;
    return jpCount >= 20 ? text : null;
  } catch {
    return null;
  }
}

/**
 * テキスト（pdf-parse / Tesseract 出力）からイベント情報を構造化抽出する。
 *
 * @param {string} text  - 抽出済みテキスト
 * @param {'full'|'pdf'} mode
 *   'full': チラシ全情報（date必須）
 *   'pdf':  PDF系（title/place/time のみ、date は HTML 側にある）
 * @returns {Object|null}
 */
function parseTextToEvent(text, mode = 'pdf') {
  const t = toHalfWidth(text.replace(/[ \t]+/g, ' ')).trim();
  if (!t) return null;

  // 日付（lib/ocrDate.js に集約。曜日カッコ無し・年なし・8/22 形式にも対応）
  // 以前はここが「YYYY年M月D日（曜）」必須で、ローカルOCRの行分割テキストを
  // ほぼ全て取りこぼしていた（構造化成功 0 件）。
  //
  // allowPast: 過去日の除外は従来どおり後段（parseOcrDate / isPast）で行う。
  // ここで null を返すと OCR 結果がキャッシュされず、終わったチラシを毎回
  // ダウンロードして OCR し直すことになる。
  const parsedDate = parseDateFromText(t, { allowPast: true });
  const dateStr    = parsedDate ? toJpDateString(parsedDate) : null;
  if (mode === 'full' && !dateStr) return null;

  // 時刻
  const timeM = t.match(/(\d{1,2}:\d{2}[～〜~]\d{1,2}:\d{2})/);

  // 場所（ラベル付き行を優先、なければ駐屯地・基地・会館などを検索）
  let place = null;
  const placeM = t.match(/(?:場所|会場|開催場所|実施場所)[：: ]\s*([^\n。、]{2,30})/);
  if (placeM) {
    place = placeM[1].trim();
  } else {
    const facilityM = t.match(/([^\s]{2,20}(?:駐屯地|基地|会館|市民会館|センター|ホール|大学|高校|区役所|庁舎|事務所|公園))/);
    if (facilityM) place = facilityM[1].trim();
  }

  // タイトル: 最初の「意味のある」日本語行（8字以上、日付行を除く）
  let title = null;
  for (const line of t.split(/\r?\n/)) {
    const l = line.trim();
    if (l.length < 6) continue;
    if (/令和|平成|^\d{4}年|^\d+月\d+日/.test(l)) continue; // 日付行スキップ
    if (/[぀-鿿]{4,}/.test(l)) {                     // 4字以上の日本語
      title = l.substring(0, 60);
      break;
    }
  }

  // 応募資格
  const ageM = t.match(/(?:対象|資格|応募資格|参加資格)[：: ]\s*([^\n。]{5,60})/);
  // 締切
  const deadM = t.match(/(?:応募締切|締切|申込締切)[：: ]\s*([^\n。]{3,30})/);
  // 備考
  const notesM = t.match(/(?:定員|注意事項|備考)[：: ]\s*([^\n。]{5,80})/);

  const result = {
    title:          title || null,
    date:           dateStr,
    place:          place || null,
    time:           timeM ? timeM[1] : null,
    ageRequirement: ageM  ? ageM[1].trim()  : null,
    deadline:       deadM ? deadM[1].trim() : null,
    notes:          notesM ? notesM[1].trim() : null,
  };

  // 有効なフィールドが1つもなければ null
  if (!result.title && !result.date && !result.place && !result.time) return null;
  return result;
}

// ── ローカル Tesseract OCR（画像用） ───────────────────────────
// tesseract コマンドを直接呼ぶ（引数は配列・画像は標準入力。シェルを通さない）。
// 以前は node-tesseract-ocr を使っていたが、コマンド文字列を組み立てて exec する作りで
// OSコマンドインジェクションの脆弱性（GHSA-8j44-735h-w4w2・修正版なし）があるため外した。
// GitHub Actions ubuntu-latest: tesseract-ocr-jpn を apt でインストール済みが前提

let tesseractAvailable = null; // null=未チェック, true/false=チェック済み

/** 画像バッファを標準入力で tesseract に渡し、認識したテキストを返す。 */
function tesseractRecognize(buf, { lang = 'jpn', oem = 1, psm = 6, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('tesseract', ['stdin', 'stdout', '-l', lang, '--oem', String(oem), '--psm', String(psm)],
      { stdio: ['pipe', 'pipe', 'pipe'], timeout: timeoutMs });
    const out = [];
    const err = [];
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(`tesseract exit ${code}: ${Buffer.concat(err).toString('utf8').slice(0, 200)}`));
    });
    child.stdin.on('error', () => { /* 異常終了時の EPIPE は close 側で扱う */ });
    child.stdin.end(buf);
  });
}

async function checkTesseractAvailable() {
  if (tesseractAvailable !== null) return tesseractAvailable;
  try {
    // 本体と日本語データ（jpn）が入っているかを言語一覧で確かめる。
    // 以前は埋め込みの 1x1 PNG で試し読みしていたが、その PNG が CRC 破損しており
    // （libpng error: IDAT: CRC error）、apt で導入済みでも毎回「利用不可」と判定されていた。
    // 2026-10-13 に本番ログで発覚。画像を使わない判定にして同じ壊れ方を起こさない。
    const { stdout, stderr } = await execFileAsync('tesseract', ['--list-langs'], { timeout: 10_000 });
    const langs = `${stdout}\n${stderr}`.split(/\r?\n/).map(s => s.trim());
    if (!langs.includes('jpn')) throw new Error('日本語データ(jpn)がありません（tesseract-ocr-jpn 未導入）');
    tesseractAvailable = true;
    console.log('[OCRエンジン] Tesseract: 利用可能');
  } catch (err) {
    // 以前は握り潰していたため「apt で入れているのに一度も動いていない」ことに
    // 気付けなかった。理由まで出す（tesseract 未導入・jpn 言語データ欠落など）。
    tesseractAvailable = false;
    console.warn(`[OCRエンジン] Tesseract: 利用不可（${String(err && err.message).slice(0, 120)}）`);
  }
  return tesseractAvailable;
}

/**
 * Tesseract で画像バッファをOCRしてテキストを返す。
 * 日本語文字が10字未満の場合は信頼度が低いとみなし null を返す。
 */
async function tryTesseractOcr(buf) {
  if (!await checkTesseractAvailable()) return null;
  try {
    const text = await tesseractRecognize(buf, { lang: 'jpn', oem: 1, psm: 6 });
    const jpCount = (text.match(/[぀-鿿]/g) || []).length;
    if (jpCount >= 10) ocrStats.localText++;
    return jpCount >= 10 ? text : null;
  } catch {
    return null;
  }
}

// ── RapidOCR（ローカルONNX OCR。APIクレジット不要） ─────────────
// GitHub Actions では scraper/requirements-ocr.txt を pip install して使う。
// 未インストール・失敗時は静かにスキップし、後続OCRへフォールバックする。

const RAPID_OCR_SCRIPT = path.join(__dirname, 'lib', 'rapidocr_cli.py');
let rapidOcrAvailable = null;
let rapidOcrPython = null;
let rapidOcrEngineName = '';   // rapidocr_cli.py --check が返したエンジン名（日本語/中国語モデルの判別用）

async function checkRapidOcrAvailable() {
  if (process.env.RAPIDOCR_DISABLED === '1') return false;
  if (rapidOcrAvailable !== null) return rapidOcrAvailable;

  const candidates = [
    process.env.PYTHON,
    process.platform === 'win32' ? 'python' : 'python3',
    'python',
  ].filter(Boolean);

  let lastReason = '';
  for (const cmd of candidates) {
    try {
      // 1回だけの確認。モデル読み込みは通常 3〜7 秒だが、Chromium と並走する負荷下では 15 秒を超え、
      // 全候補が時間切れになるとこの実行中ずっと RapidOCR が「利用不可」になる（2026-10-13 に手元で再現）
      const { stdout } = await execFileAsync(cmd, [RAPID_OCR_SCRIPT, '--check'], { timeout: 60_000, maxBuffer: 1024 * 1024 });
      let engine = '';
      try { engine = JSON.parse(stdout).engine || ''; } catch { /* 旧CLIは engine を返さない */ }
      rapidOcrPython = cmd;
      rapidOcrAvailable = true;
      rapidOcrEngineName = engine;
      console.log(`[OCRエンジン] RapidOCR: 利用可能（${cmd}${engine ? ` / ${engine}` : ''}）`);
      // 中国語モデルはかなを落として簡体字に化ける。動きはするが品質が大きく落ちるので知らせる
      if (/\(ch\)/.test(engine)) {
        console.warn('[OCRエンジン] RapidOCR: 中国語モデルで動作中です。日本語モデルを使うには'
          + ' scraper/requirements-ocr.txt（rapidocr）を導入してください');
      }
      return true;
    } catch (err) {
      // rapidocr_cli.py は失敗時も {"ok":false,"error":...} を stdout に出す（モデルのハッシュ不一致など）。
      // 理由を残さないと「未導入」と区別できない
      try { lastReason = JSON.parse(err.stdout).error || ''; } catch { /* python 自体が無い等 */ }
      /* try next python command */
    }
  }

  rapidOcrAvailable = false;
  console.warn(`[OCRエンジン] RapidOCR: 利用不可（${lastReason ? String(lastReason).slice(0, 200) : 'python / rapidocr 未導入'}）`);
  return false;
}

/**
 * RapidOCRで画像バッファをOCRしてテキストを返す。
 * 日本語文字が10字未満の場合は信頼度が低いとみなし null を返す。
 */
async function tryRapidOcr(buf, label = 'RapidOCR') {
  if (!await checkRapidOcrAvailable()) return null;
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jsdf-rapidocr-'));
  const imgPath = path.join(tmpDir, 'input.jpg');
  try {
    await fsp.writeFile(imgPath, buf);
    const { stdout } = await execFileAsync(
      rapidOcrPython,
      [RAPID_OCR_SCRIPT, imgPath],
      { timeout: 75_000, maxBuffer: 2 * 1024 * 1024 }
    );
    const json = JSON.parse(stdout);
    const text = (json.text || '').trim();
    const jpCount = (text.match(/[぀-鿿]/g) || []).length;
    if (jpCount >= 10) {
      ocrStats.localText++;
      console.log(`[${label}] RapidOCR 成功`);
      return text;
    }
    return null;
  } catch (err) {
    // rapidocr_cli.py は例外時に {"ok":false,"error":...} を stdout に出して exit 1 する。
    // execFile の err.message は「Command failed」だけで原因が分からないため詳細を拾う
    let detail = err.message;
    const out = `${err.stdout || ''}`.trim();
    const errOut = `${err.stderr || ''}`.trim();
    if (out) {
      try { detail = JSON.parse(out).error || detail; } catch { detail = out.slice(0, 200); }
    } else if (errOut) {
      detail = errOut.slice(0, 200);
    }
    console.warn(`[${label}] RapidOCR エラー: ${detail}`);
    return null;
  } finally {
    fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── OCR前の画像正規化（巨大画像のリサイズ・再エンコード） ─────────
// Groq は 33,177,600px 超の画像を 400、巨大ファイルを 413 で拒否し、
// 巨大画像はローカル OCR（Tesseract/RapidOCR）のタイムアウト・メモリ失敗も招く。
// API へ流す前にローカルで縮小し、無駄なフォールバックとクォータ消費を防ぐ。
// sharp が使えない環境では素通し（従来動作）。
const OCR_MAX_PIXELS = Number.parseInt(process.env.OCR_MAX_PIXELS || '20000000', 10);  // 2,000万px
const OCR_MAX_BYTES  = Number.parseInt(process.env.OCR_MAX_BYTES  || '3000000', 10);   // 3MB（base64で約4MB）

let sharpModule; // 遅延ロード。未インストールなら null
function getSharp() {
  if (sharpModule === undefined) {
    try { sharpModule = require('sharp'); } catch { sharpModule = null; }
  }
  return sharpModule;
}

/**
 * OCR に送る画像バッファを正規化する。
 * - 画素数・バイト数が上限を超える場合は縮小して JPEG に再エンコード
 * - CMYK など OCR API が拒否しやすい色空間も sRGB JPEG に変換
 * - デコード不能（画像を装った HTML エラーページ等）は ok:false を返し、
 *   呼び出し側は API 送信をスキップする（400 での失敗が確定しているため）
 * @returns {{buf: Buffer, mime: string, ok: boolean}}
 */
async function prepareImageForOcr(buf, mime, label = 'OCR') {
  const sharp = getSharp();
  if (!sharp) return { buf, mime, ok: true };
  try {
    const meta = await sharp(buf, { limitInputPixels: false }).metadata();
    const pixels = (meta.width || 0) * (meta.height || 0);
    if (!pixels) return { buf, mime, ok: true };
    const needsRework = pixels > OCR_MAX_PIXELS
      || buf.length > OCR_MAX_BYTES
      || /cmyk/i.test(meta.space || '');
    if (!needsRework) return { buf, mime, ok: true };

    const scale = Math.min(1, Math.sqrt(OCR_MAX_PIXELS / pixels));
    const width = Math.max(1, Math.floor((meta.width || 1) * scale));
    let out = await sharp(buf, { limitInputPixels: false })
      .rotate() // EXIF の回転を反映（回転情報は JPEG 再エンコードで失われるため）
      .resize({ width, withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    if (out.length > OCR_MAX_BYTES) {
      out = await sharp(out).jpeg({ quality: 60 }).toBuffer();
    }
    console.log(`[${label}] 巨大画像を縮小: ${meta.width}x${meta.height}/${buf.length}B → 幅${width}px/${out.length}B`);
    return { buf: out, mime: 'image/jpeg', ok: true };
  } catch (err) {
    console.warn(`[${label}] 画像デコード失敗（API送信をスキップ）: ${err.message}`);
    return { buf, mime, ok: false };
  }
}

// ── OCR.space（無料APIフォールバック） ─────────────────────────
// Free plan: 25,000 req/month, 500 req/day/IP, 1MB/file, PDF 3 pages.
// 既存のassetCacheにより同一ファイルは二度OCRしない。

let ocrSpaceQuotaExhausted = false;

let ocrSpaceKeyWarned = false;

async function callOcrSpaceText(base64, mimeType, label = 'OCR.space') {
  if (!process.env.OCR_SPACE_API_KEY) {
    // キー未登録だとこの段は丸ごと死にコードになる。無言だと気付けないので1回だけ出す
    if (!ocrSpaceKeyWarned) {
      ocrSpaceKeyWarned = true;
      console.warn('[OCRエンジン] OCR.space: OCR_SPACE_API_KEY 未設定 → この段は常にスキップされます');
    }
    return null;
  }
  if (ocrSpaceQuotaExhausted) {
    console.warn(`[${label}] OCR.space クォータ枯渇フラグ → スキップ`);
    return null;
  }

  const maxBytes = Number.parseInt(process.env.OCR_SPACE_MAX_BYTES || '900000', 10);
  const approxBytes = Math.floor(base64.length * 3 / 4);
  if (Number.isFinite(maxBytes) && approxBytes > maxBytes) {
    console.log(`[${label}] OCR.space free limit回避: ${approxBytes} bytes`);
    return null;
  }

  const form = new FormData();
  form.append('apikey', process.env.OCR_SPACE_API_KEY);
  form.append('base64Image', `data:${mimeType};base64,${base64}`);
  form.append('language', process.env.OCR_SPACE_LANGUAGE || 'jpn');
  form.append('OCREngine', process.env.OCR_SPACE_ENGINE || '1');
  form.append('isOverlayRequired', 'false');
  form.append('scale', 'true');
  if (mimeType === 'application/pdf') form.append('filetype', 'PDF');

  try {
    const res = await fetchWithTimeout('https://api.ocr.space/parse/image', { method: 'POST', body: form }, 90_000);
    if (!res.ok) {
      if (res.status === 429 || res.status === 403) ocrSpaceQuotaExhausted = true;
      console.warn(`[${label}] OCR.space HTTP ${res.status}`);
      return null;
    }

    const json = await res.json();
    const errors = [
      ...(Array.isArray(json.ErrorMessage) ? json.ErrorMessage : json.ErrorMessage ? [json.ErrorMessage] : []),
      ...(Array.isArray(json.ErrorDetails) ? json.ErrorDetails : json.ErrorDetails ? [json.ErrorDetails] : []),
    ].join(' ');
    if (json.IsErroredOnProcessing || errors) {
      if (/quota|limit|maximum|daily|monthly/i.test(errors)) ocrSpaceQuotaExhausted = true;
      console.warn(`[${label}] OCR.space エラー: ${errors.slice(0, 140)}`);
      return null;
    }

    const text = (json.ParsedResults || []).map(r => r.ParsedText || '').filter(Boolean).join('\n\n').trim();
    if (!text) return null;
    console.log(`[${label}] OCR.space 成功`);
    return text;
  } catch (err) {
    console.warn(`[${label}] OCR.space エラー: ${err.message}`);
    return null;
  }
}

async function hasAnyOcrEngine() {
  if (process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY || process.env.MISTRAL_API_KEY || process.env.OCR_SPACE_API_KEY) {
    return true;
  }
  return await checkTesseractAvailable() || await checkRapidOcrAvailable();
}

// ── OCR 稼働統計（ワークフローの健全性チェックが読む） ─────────────
// 2026-07-17 の Groq llama-4-scout 廃止、2026-08-11 の Gemini 2.0 Flash 廃止は
// いずれも「総イベント数」には即座に現れず（キャッシュが穴を埋めるため）、
// 1か月以上気付けなかった。OCR 層そのものの成否を数えて外に出す。
const ocrStats = {
  attempted:  0,  // OCR を試行したアセット数（キャッシュヒットを除く）
  cacheHits:  0,  // 既存 OCR 結果を再利用した数
  localText:  0,  // Tesseract/RapidOCR で生テキストが取れた数
  structured: 0,  // 構造化イベントとして成立した数（これが 0 なら OCR は死んでいる）
  engine:     { pdftext: 0, tesseract: 0, rapidocr: 0, groq: 0, ocrspace: 0, mistral: 0, gemini: 0 },
  errors:     { groq: 0, ocrspace: 0, mistral: 0, gemini: 0 },
  // API は応答したが JSON として読めなかった件数（errors とは別。以前は数えておらず無言で消えていた）
  parseFailures: { groq: 0, gemini: 0 },
  refreshed:  0,   // 旧ローカルOCR（中国語モデル）の誤読をキャッシュから読み直して置き換えた数
  models:     {},  // 実際に使ったモデルID（廃止追従の記録）
};

/** OCR 成功をエンジン別に記録する */
function noteOcrSuccess(engine) {
  ocrStats.structured++;
  if (engine in ocrStats.engine) ocrStats.engine[engine]++;
}

/**
 * 抽出テキストを構造化し、成功したらどのエンジンが効いたかを記録する。
 * parseTextToEvent を直接呼ぶと「どの段で取れたか」が統計に残らない。
 */
/** JST の今日 "YYYY-MM-DD" */
function jstTodayStr() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * LLM の抽出結果（YYYY-MM-DD 形式）を、既存 OCR 経路が扱う形
 * （date は「YYYY年M月D日（曜）」）へ揃える。
 */
function llmEventToOcrShape(llm) {
  if (!llm) return null;
  return {
    title:          llm.title,
    date:           llm.date    ? toJpDateString({ dateStr: llm.date })    : null,
    endDate:        llm.endDate ? toJpDateString({ dateStr: llm.endDate }) : null,
    place:          llm.place,
    time:           llm.time,
    ageRequirement: llm.ageRequirement,
    deadline:       llm.deadline,
    notes:          llm.notes,
    url:            llm.url,
  };
}

/**
 * 段1: 抽出テキストを構造化する。
 *
 * ローカル OCR（Tesseract/RapidOCR）の生テキストは行が分断されるため、
 * 正規表現（parseTextToEvent）だけではタイトル・場所を取りこぼしやすい。
 * 先に LLM で規定スキーマへ整理し、駄目なら従来の正規表現に落とす。
 *
 * 方針: LLM は「足す」だけで「引かない」。
 *   - LLM が使えない/失敗した → 従来どおり正規表現の結果を使う
 *   - LLM がタイトルを取れなかった → 正規表現の結果を使う（今より悪くしない）
 *   - LLM が日付を取れず正規表現が取れた → 日付だけ正規表現から補う
 * 実際に情報を落とす判断は、段2（検査）・段3（一次ソース再検査）で行う。
 */
async function structureOcrText(text, mode, engine, opts = {}) {
  const fallback = parseTextToEvent(text, mode);

  if (llmClient.hasLlm()) {
    let llm = null;
    try {
      llm = await llmClient.extractEventFromText(text, {
        prefLabel: opts.prefLabel || '',
        today:     jstTodayStr(),
        label:     `LLM整形/${engine}`,
      });
    } catch (err) {
      console.warn(`[LLM整形/${engine}] 失敗（正規表現にフォールバック）: ${err.message}`);
    }
    const shaped = llmEventToOcrShape(llm);
    if (shaped && shaped.title) {
      if (!shaped.date && fallback?.date) shaped.date = fallback.date;
      if (mode !== 'full' || shaped.date) {
        noteOcrSuccess(engine);
        ocrStats.llmStructured = (ocrStats.llmStructured || 0) + 1;
        return shaped;
      }
    }
  }

  if (fallback) noteOcrSuccess(engine);
  return fallback;
}

// ── ローカルOCR（無料）の共通経路 ─────────────────────────────
/**
 * ローカルOCRで読み、構造化まで行う。RapidOCR（日本語モデル）→ Tesseract の順。
 *
 * 2026-10-13 に実チラシ5枚で比較し、RapidOCR（日本語 PP-OCRv6）が全件で Tesseract を
 * 上回った（Tesseract は写真・装飾文字の上ではほぼ読めない）。以前は Tesseract が先だったが、
 * Tesseract は起動チェックの不具合で一度も動いておらず、実際の順序は RapidOCR が先頭だった。
 * その実態に合わせ、Tesseract は RapidOCR が使えない／読めないときの予備にする。
 */
async function localOcrStructured(buf, mode, label) {
  const rapidText = await tryRapidOcr(buf, label);
  if (rapidText) {
    const r = await structureOcrText(rapidText, mode, 'rapidocr');
    if (r) { console.log(`[${label}] RapidOCR 構造化成功`); return r; }
  }
  const tessText = await tryTesseractOcr(buf);
  if (tessText) {
    const r = await structureOcrText(tessText, mode, 'tesseract');
    if (r) { console.log(`[${label}] Tesseract 構造化成功`); return r; }
  }
  return null;
}

/** PDF を画像化し、ページ順にローカルOCRで読む（先頭2ページまで） */
async function localOcrPdfPages(pdfBuf, mode, label, pages = null) {
  const imgs = pages || await pdfToImages(pdfBuf, 2);
  for (const img of imgs) {
    const r = await localOcrStructured(img, mode, label);
    if (r) return r;
  }
  return null;
}

/** OCR 成功結果を保存する（新パイプラインの印を付ける。旧結果の読み直し判定に使う） */
function storeOcrResult(hash, url, result, extra = {}) {
  assetCache.set(hash, {
    ocr_status: 'success', last_ocr_at: new Date().toISOString(), url, result,
    ocr_pipeline: OCR_PIPELINE_VERSION, ...extra,
  });
}

// 旧ローカルOCR（中国語モデル）の誤読を読み直す上限（1実行あたり）。
// ローカルOCR＋LLM整形だけで行い、API の画像OCRは呼ばない（取得済みアセットの再OCR禁止の方針）。
const OCR_REFRESH_LIMIT = (() => {
  const n = Number.parseInt(process.env.OCR_REFRESH_LIMIT || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 20;
})();
let ocrRefreshUsed = 0;

/** このキャッシュエントリをこの実行で読み直すか（上限内かつ誤読の疑いあり） */
function willRefreshLegacyOcr(entry) {
  return ocrRefreshUsed < OCR_REFRESH_LIMIT && needsLocalReocr(entry);
}

/**
 * OCR キャッシュを引く。旧パイプラインの誤読が疑われる結果は、ローカルOCRで1回だけ読み直す。
 * 読み直しで誤読の無い結果が得られた場合だけ置き換え、そうでなければ旧結果を使い続ける
 * （今より悪くしない）。
 * @returns {Promise<{hit: boolean, result?: Object}>}
 */
async function lookupOcrCache(dl, { url, label, mode, isPdf }) {
  const cached = assetCache.getByHash(dl.hash);
  if (!cached || !cached.result) return { hit: false };
  const name = String(url || '').split('/').pop();
  if (dl.buf && willRefreshLegacyOcr(cached)) {
    ocrRefreshUsed++;
    let fresh = null;
    if (isPdf) {
      fresh = await localOcrPdfPages(dl.buf, mode, label);
    } else {
      const prep = await prepareImageForOcr(dl.buf, dl.mime, label);
      if (prep.ok) fresh = await localOcrStructured(prep.buf, mode, label);
    }
    if (fresh && !looksMisread(fresh) && (mode !== 'full' || fresh.date)) {
      storeOcrResult(dl.hash, url, fresh, { refreshed_from_legacy: true });
      ocrStats.refreshed = (ocrStats.refreshed || 0) + 1;
      console.log(`[${label}] 旧OCRの誤読を読み直し: ${name} 「${cached.result.title || ''}」→「${fresh.title || ''}」`);
      return { hit: true, result: fresh };
    }
    assetCache.set(dl.hash, { refreshed_for: OCR_PIPELINE_VERSION });
    console.log(`[${label}] 旧OCRの読み直しで改善せず（以後は再試行しない）: ${name}`);
  }
  ocrStats.cacheHits++;
  console.log(`[${label}] キャッシュヒット: ${name}`);
  return { hit: true, result: cached.result };
}

const OCR_STATS_PATH = path.join(__dirname, 'ocr-stats.json');
// カットオフ（時間切れ打ち切り）の結果。ワークフローが実行サマリと管理者通知に使う
const CUTOFF_REPORT_PATH = path.join(__dirname, 'cutoff-report.json');

/** カットオフの結果を scraper/cutoff-report.json に書き出す */
function writeCutoffReport(cutoff, skippedTasks) {
  const report = {
    enabled:  Boolean(cutoff && cutoff.enabled),
    hit:      Boolean(cutoff && cutoff.hit),
    deadline: cutoff && cutoff.deadlineMs ? new Date(cutoff.deadlineMs).toISOString() : null,
    skippedPrefs: skippedTasks.map(t => ({ key: t.key, label: t.label })),
    generatedAt: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(CUTOFF_REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  } catch (err) {
    console.warn(`[カットオフ] レポート書き出し失敗: ${err.message}`);
  }
  if (report.hit) {
    console.log(`[カットオフ] 時間切れで ${report.skippedPrefs.length} 地本を見送りました`
      + `（${report.skippedPrefs.map(p => p.label).join('・') || 'なし'}）。見送った地本は前回データのままです`);
  } else if (report.enabled) {
    console.log('[カットオフ] 期限内に完了しました（打ち切りなし）');
  }
}

/**
 * ローカルOCRの利用可否と API キーの有無を統計に載せる（キーの値は載せない）。
 * 利用可否の判定は初回呼び出し時にキャッシュされるため、この実行で使ったものと同じ結果になる。
 */
async function probeOcrEngines() {
  ocrStats.local = {
    tesseract: await checkTesseractAvailable(),
    rapidocr:  await checkRapidOcrAvailable(),
    rapidocrEngine: rapidOcrEngineName || null,
    pdftoppm:  await checkPdftoppm(),
  };
  ocrStats.keys = {
    groq:     Boolean(process.env.GROQ_API_KEY),
    gemini:   Boolean(process.env.GEMINI_API_KEY),
    mistral:  Boolean(process.env.MISTRAL_API_KEY),
    ocrspace: Boolean(process.env.OCR_SPACE_API_KEY),
  };
  ocrStats.quotaExhausted = {
    groq: groqQuotaExhausted, gemini: geminiQuotaExhausted,
    mistral: mistralQuotaExhausted, ocrspace: ocrSpaceQuotaExhausted,
  };
}

/** OCR 稼働統計を scraper/ocr-stats.json に書き出し、サマリを標準出力にも出す */
function writeOcrStats() {
  const cloudErrors = Object.values(ocrStats.errors).reduce((a, b) => a + b, 0);
  const summary = {
    ...ocrStats,
    cloudErrors,
    generatedAt: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(OCR_STATS_PATH, JSON.stringify(summary, null, 2), 'utf8');
  } catch (err) {
    console.warn(`[OCR統計] 書き出し失敗: ${err.message}`);
  }
  console.log('[OCR統計]'
    + ` 試行 ${ocrStats.attempted} 件 / キャッシュ再利用 ${ocrStats.cacheHits} 件`
    + ` / ローカル生テキスト ${ocrStats.localText} 件 / 構造化成功 ${ocrStats.structured} 件`
    + ` / クラウド失敗 ${cloudErrors} 件`
    + ` / JSON読取失敗 ${Object.values(ocrStats.parseFailures).reduce((a, b) => a + b, 0)} 件`
    + ` / 旧OCR読み直し ${ocrStats.refreshed} 件`);
  console.log(`  エンジン別成功: ${Object.entries(ocrStats.engine).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`  使用モデル: ${Object.entries(ocrStats.models).map(([k, v]) => `${k}=${v}`).join(' ') || '(未使用)'}`);
}

// ── OCR モデルIDの解決（プロバイダ側の廃止に自動追従） ────────────
// 固定IDを1つだけ持つ設計だと、モデルが廃止された瞬間に 404 を吐き続けて
// OCR が全滅する（実際に Groq・Gemini の両方で起きた）。候補リストを持ち、
// プロバイダの models API に実在するものを実行時に選ぶ。
//   - env（GROQ_OCR_MODEL / GEMINI_OCR_MODEL）が最優先
//   - models API が引けない場合は候補の先頭を使う（従来どおりの挙動）
//   - 呼び出しが 404（モデル無し）を返したらそのIDを外して再解決する

// 候補は 2026-08-18 に各プロバイダの公式ドキュメントで実在を確認したもの。
// リストが古くなっても discover（lib/ocrModel.js）が一覧から選び直すので、
// ここが陳腐化しただけで OCR が止まることはない。
const GROQ_VISION_MODEL_CANDIDATES = [
  process.env.GROQ_OCR_MODEL,
  // console.groq.com/docs/vision が挙げる唯一の画像入力モデル（2026-10-13 確認。
  // 20MB/リクエスト・3枚まで・JSONモード対応。Preview 扱い）。
  // 旧候補 qwen/qwen3.6-27b は廃止済みで、本番では discover が毎回これを自動選択していた
  'qwen/qwen3.8-27b',
].filter(Boolean);

const GEMINI_MODEL_CANDIDATES = [
  process.env.GEMINI_OCR_MODEL,
  'gemini-3.5-flash-lite',               // 最安・最速。抽出用途の推奨モデル
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
].filter(Boolean);

const MISTRAL_OCR_MODEL = process.env.MISTRAL_OCR_MODEL || 'mistral-ocr-latest';

/** Groq の利用可能モデルID一覧を取得する（失敗時は null） */
async function listGroqModels() {
  try {
    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${process.env.GROQ_API_KEY}` },
    }, 15_000);
    if (!res.ok) return null;
    const json = await res.json();
    return (json.data || []).filter(m => m.active !== false).map(m => m.id);
  } catch { return null; }
}

/** Gemini の利用可能モデルID一覧を取得する（generateContent 対応のみ。失敗時は null） */
async function listGeminiModels() {
  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GEMINI_API_KEY}&pageSize=200`,
      {}, 15_000);
    if (!res.ok) return null;
    const json = await res.json();
    return (json.models || [])
      .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, ''));
  } catch { return null; }
}

// 解決ロジック本体は lib/ocrModel.js（ユニットテスト: shared/ocrModel.test.cjs）
const groqModelResolver = new OcrModelResolver({
  provider: 'groq', candidates: GROQ_VISION_MODEL_CANDIDATES, listModels: listGroqModels,
  discover: discoverGroqModel,
});
const geminiModelResolver = new OcrModelResolver({
  provider: 'gemini', candidates: GEMINI_MODEL_CANDIDATES, listModels: listGeminiModels,
  discover: discoverGeminiModel,
});

/** 解決結果を統計にも残す（廃止追従の記録） */
async function resolveOcrModel(provider, resolver) {
  const id = await resolver.resolve();
  ocrStats.models[provider] = id || 'none';
  return id;
}

const resolveGroqModel   = () => resolveOcrModel('groq',   groqModelResolver);
const resolveGeminiModel = () => resolveOcrModel('gemini', geminiModelResolver);

/** 404（モデル廃止）を受けたモデルIDを候補から外し、次回の再解決を促す */
function markModelDead(provider, modelId) {
  (provider === 'groq' ? groqModelResolver : geminiModelResolver).markDead(modelId);
}

// ── Groq OCR（画像専用: 栃木・富山・兵庫・滋賀・奈良 など） ────────
// ※ Groq は PDF 非対応 → PDF は引き続き Gemini を使用
// 旧 meta-llama/llama-4-scout-17b-16e-instruct は 2026-07-17 に廃止された。
// モデルIDは resolveGroqModel() が実行時に決める（上記「OCRモデルIDの解決」参照）。

let groqQuotaExhausted = false;

/**
 * Groq Vision API を呼び出す共通関数（画像のみ対応、PDF不可）。
 * 429 時は 30 秒待機して 1 回リトライ。リトライ後も失敗で枯渇フラグをセット。
 *
 * @param {string} base64   - 画像の base64 文字列
 * @param {string} mimeType - 画像の MIME タイプ（例: "image/jpeg"）
 * @param {string} prompt   - OCR プロンプト
 * @param {string} label    - ログ用ラベル
 * @returns {Object|null}
 */
async function callGroqOcr(base64, mimeType, prompt, label = 'OCR') {
  if (!process.env.GROQ_API_KEY) return null;
  if (groqQuotaExhausted) {
    console.warn(`[${label}] Groq クォータ枯渇フラグ → スキップ`);
    return null;
  }
  const model = await resolveGroqModel();
  if (!model) {
    console.warn(`[${label}] Groq: 利用可能なモデルがありません → スキップ`);
    return null;
  }
  const retryDelays = [30_000];
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    let apiRes;
    try {
      apiRes = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{
          role:    'user',
          content: [
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
            { type: 'text',      text:      prompt },
          ],
        }],
        max_tokens:  512,
        temperature: 0,
      }),
      });
    } catch (err) {
      ocrStats.errors.groq++;
      console.warn(`[${label}] Groq 通信エラー: ${err.message}`);
      return null;
    }
    if (!apiRes.ok) {
      if (apiRes.status === 429 && attempt < retryDelays.length) {
        console.warn(`[${label}] Groq 429 → ${retryDelays[attempt] / 1000}秒待機してリトライ`);
        await sleep(retryDelays[attempt]);
        continue;
      }
      if (apiRes.status === 429) {
        console.warn(`[${label}] Groq 429 リトライ後も失敗 → クォータ枯渇フラグをセット`);
        groqQuotaExhausted = true;
        return null;
      }
      const errText = await apiRes.text();
      ocrStats.errors.groq++;
      console.warn(`[${label}] Groq エラー (${apiRes.status}): ${errText.slice(0, 120)}`);
      // モデル廃止（404 / decommissioned）は候補を切り替えて 1 度だけやり直す
      if (isModelGoneError(apiRes.status, errText)) {
        markModelDead('groq', model);
        const next = await resolveGroqModel();
        if (next && next !== model) return callGroqOcr(base64, mimeType, prompt, label);
      }
      return null;
    }
    const apiJson   = await apiRes.json();
    const text      = apiJson.choices?.[0]?.message?.content ?? '';
    const jsonMatch = text.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    if (!jsonMatch) {
      ocrStats.parseFailures.groq++;
      console.warn(`[${label}] Groq JSON パース失敗: ${text.slice(0, 100)}`);
      return null;
    }
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed) noteOcrSuccess('groq');
      return parsed;
    } catch {
      ocrStats.parseFailures.groq++;
      console.warn(`[${label}] Groq 応答の JSON が壊れています: ${text.slice(0, 100)}`);
      return null;
    }
  }
  return null;
}

// ── PDF → 画像変換（poppler-utils / pdftoppm） ─────────────────────
// PDFをJPEG画像配列に変換することで、Groq VisionなどのOCRに渡せるようにする。
// pdftoppm は GitHub Actions Ubuntu に apt でインストール済みが前提。

let pdftoppmAvailable = null;

async function checkPdftoppm() {
  if (pdftoppmAvailable !== null) return pdftoppmAvailable;
  try {
    await execFileAsync('pdftoppm', ['-v'], { timeout: 5000 });
    pdftoppmAvailable = true;
  } catch {
    pdftoppmAvailable = false;
  }
  return pdftoppmAvailable;
}

/**
 * PDFバッファを JPEG 画像バッファの配列に変換する（先頭 maxPages ページ）。
 * pdftoppm（poppler-utils）が必要。利用不可なら空配列を返す。
 */
async function pdfToImages(pdfBuf, maxPages = 2) {
  if (!await checkPdftoppm()) return [];
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jsdf-pdf-'));
  const pdfPath = path.join(tmpDir, 'input.pdf');
  try {
    await fsp.writeFile(pdfPath, pdfBuf);
    await execFileAsync('pdftoppm', [
      '-jpeg', '-r', '150', '-l', String(maxPages),
      pdfPath, path.join(tmpDir, 'page'),
    ], { timeout: 30_000 });
    const files = (await fsp.readdir(tmpDir))
      .filter(f => /\.(jpg|jpeg)$/i.test(f))
      .sort()
      .slice(0, maxPages);
    const bufs = await Promise.all(files.map(f => fsp.readFile(path.join(tmpDir, f))));
    // 大判ポスターPDF は 150dpi でも 3,000万px 超になり OCR API に拒否されるため縮小する
    const prepped = [];
    for (const b of bufs) prepped.push((await prepareImageForOcr(b, 'image/jpeg', 'PDF2IMG')).buf);
    return prepped;
  } catch (err) {
    console.warn('[PDF2IMG]', err.message);
    return [];
  } finally {
    fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── Mistral OCR（PDFネイティブサポート） ──────────────────────────
// Mistral AI OCR API: PDF を直接 OCR してマークダウンで返す。
// 無料枠あり（新規アカウント時のクレジット）。
// 必要環境変数: MISTRAL_API_KEY

let mistralQuotaExhausted = false;

/**
 * Mistral OCR API で PDF/画像をOCRしてイベント情報JSONを返す。
 * API が返したマークダウン全文を parseTextToEvent() で構造化する。
 * @param {string} base64 - ファイルのbase64
 * @param {'application/pdf'|string} mimeType
 * @param {string} label
 */
async function callMistralOcr(base64, mimeType, label = 'Mistral-OCR') {
  if (!process.env.MISTRAL_API_KEY) return null;
  if (mistralQuotaExhausted) {
    console.warn(`[${label}] Mistral クォータ枯渇 → スキップ`);
    return null;
  }
  try {
    const isPdf   = mimeType === 'application/pdf';
    const dataUri = `data:${mimeType};base64,${base64}`;
    const body    = {
      model: MISTRAL_OCR_MODEL,
      document: isPdf
        ? { type: 'document_url', document_url: dataUri }
        : { type: 'image_url',    image_url:    dataUri },
    };
    const res = await fetchWithTimeout('https://api.mistral.ai/v1/ocr', {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${process.env.MISTRAL_API_KEY}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify(body),
    }, 90_000);
    if (!res.ok) {
      if (res.status === 429 || res.status === 402) {
        console.warn(`[${label}] Mistral ${res.status} → クォータ枯渇フラグ`);
        mistralQuotaExhausted = true;
        return null;
      }
      // 400 はステータスだけでは原因が分からずデバッグできなかったため本文も出す
      // （対応形式は PNG / JPEG / AVIF / PDF / PPTX / DOCX。それ以外は 400 になる）
      const errText = await res.text().catch(() => '');
      ocrStats.errors.mistral++;
      console.warn(`[${label}] Mistral エラー: ${res.status} ${errText.slice(0, 160)}`);
      return null;
    }
    const json = await res.json();
    const text = (json.pages || []).map(p => p.markdown || '').filter(Boolean).join('\n\n');
    if (!text.trim()) return null;
    // 他のOCR経路と同じく段1（LLM整形）→ 正規表現の順で構造化する。
    // 以前は正規表現だけで、Mistral が読めても会場・タイトルを取りこぼしていた。
    const result = await structureOcrText(text, 'full', 'mistral');
    if (result) console.log(`[${label}] Mistral OCR 成功`);
    return result;
  } catch (err) {
    ocrStats.errors.mistral++;
    console.warn(`[${label}] Mistral エラー: ${err.message}`);
    return null;
  }
}

// ── Gemini OCR（PDF専用: 岩手・青森・三重・和歌山 など） ───────────
// Gemini は PDF をネイティブサポート。Groq はPDF非対応のため PDF のみ引き続き使用。
// 無料枠: 1,500 RPD / 15 RPM

let geminiQuotaExhausted = false;

/** OCR結果フィールドを安全に文字列化してtrimする（非文字列・nullも許容） */
function safeStr(v) {
  if (!v) return '';
  if (typeof v === 'string') {
    const t = v.trim();
    // OCR/LLM が JSON の null を文字列 "null"/"undefined" として返すことがある → 空扱い
    if (/^(null|undefined)$/i.test(t)) return '';
    return t;
  }
  if (Array.isArray(v)) return v.map(safeStr).filter(Boolean).join(' ').trim();
  return String(v).trim();
}

/**
 * Gemini OCR API を呼び出す共通関数（PDF専用。画像は callGroqOcr を使うこと）。
 * 429 時は 60 秒待機して 1 回リトライ。リトライ後も失敗で枯渇フラグをセット。
 *
 * OCR必須地本（PDF形式）:
 *   - 岩手・青森など: PDF形式のイベント情報（PDF_OCR_PROMPT）
 *   - 三重・和歌山: チラシPDF（FLYER_OCR_PROMPT）
 *
 * @param {Array} parts - Gemini API parts 配列（inline_data + text）
 * @param {string} label - ログ用ラベル
 * @returns {Object|null}
 */
async function callGeminiOcr(parts, label = 'PDF-OCR') {
  if (!process.env.GEMINI_API_KEY) return null;
  if (geminiQuotaExhausted) {
    console.warn(`[${label}] Gemini クォータ枯渇フラグ → スキップ`);
    return null;
  }
  const model = await resolveGeminiModel();
  if (!model) {
    console.warn(`[${label}] Gemini: 利用可能なモデルがありません → スキップ`);
    return null;
  }
  const retryDelays = [60_000];
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    let apiRes;
    try {
      // PDF/画像を丸ごと送るため既定の 45 秒では足りないことがある（本番で timeout 5 件/回を確認）。
      // 他のPDF対応API（Mistral・OCR.space）と同じ 90 秒にそろえる
      apiRes = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method:  'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { maxOutputTokens: 512, temperature: 0 },
          }),
        },
        90_000
      );
    } catch (err) {
      ocrStats.errors.gemini++;
      console.warn(`[${label}] Gemini 通信エラー: ${err.message}`);
      return null;
    }
    if (!apiRes.ok) {
      if (apiRes.status === 429 && attempt < retryDelays.length) {
        const wait = retryDelays[attempt];
        console.warn(`[${label}] Gemini 429 → ${wait / 1000}秒待機してリトライ`);
        await sleep(wait);
        continue;
      }
      if (apiRes.status === 429) {
        console.warn(`[${label}] Gemini 429 リトライ後も失敗 → クォータ枯渇フラグをセット`);
        geminiQuotaExhausted = true;
        return null;
      }
      const errText = await apiRes.text();
      ocrStats.errors.gemini++;
      console.warn(`[${label}] Gemini エラー (${apiRes.status}): ${errText.slice(0, 100)}`);
      // モデル廃止（404 / no longer available）は候補を切り替えて 1 度だけやり直す
      if (isModelGoneError(apiRes.status, errText)) {
        markModelDead('gemini', model);
        const next = await resolveGeminiModel();
        if (next && next !== model) return callGeminiOcr(parts, label);
      }
      return null;
    }
    const apiJson   = await apiRes.json();
    const text      = apiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const jsonMatch = text.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    // 応答はあったが JSON にならなかった（出力上限での途中切れ等）。以前は無言で null を返し、
    // 失敗件数にも数えていなかったため「エラーなし・成功0件」に見えていた
    const finish = apiJson.candidates?.[0]?.finishReason || '';
    if (!jsonMatch) {
      ocrStats.parseFailures.gemini++;
      console.warn(`[${label}] Gemini 応答を JSON として読めません（finishReason=${finish || '不明'}）: ${text.slice(0, 80)}`);
      return null;
    }
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed) noteOcrSuccess('gemini');
      return parsed;
    } catch {
      ocrStats.parseFailures.gemini++;
      console.warn(`[${label}] Gemini 応答の JSON が壊れています（finishReason=${finish || '不明'}）`);
      return null;
    }
  }
  return null;
}

// ── OCR 共通ルール（全プロンプトの title / deadline 定義に埋め込む） ──
// 2026-07-02 の全件監査で OCR 由来の不良タイトル（部隊名のみ・受付時刻・装備スペック・
// 調達文書等）が多数見つかったため、抽出段階でも抑止する（最終防御は titleQuality）。
const OCR_TITLE_RULE = 'に書かれた正確なイベント名。'
  + '部隊名・学校名・組織名だけを返さない（例:「海上自衛隊」「防衛医科大学校」は不可。種別まで含めて「防衛医科大学校 説明会」のように）。'
  + '受付時間・装備の性能諸元・住所・電話番号・「詳細はこちら」等の案内文・入札/契約などの調達文書の件名はイベント名ではない。'
  + 'イベント名が読み取れない場合はnull';
const OCR_DEADLINE_RULE = '応募締切日（例: 4月24日（金））。'
  + '「定員に達し次第締切」等の条件文のみで具体的な日付がない場合はnull';

const OCR_PROMPT = `この自衛隊イベントのポスター画像から情報を抽出してください。
以下のJSONのみを返してください（説明文不要）。該当情報がない項目はnullにしてください。
{
  "title": "ポスター${OCR_TITLE_RULE}",
  "place": "開催場所・会場名（施設名のみ、住所不要）",
  "time": "開催時間（例: 10:00～16:00）",
  "ageRequirement": "参加資格・対象者を簡潔に（例: 中学生以上33歳未満、日本国籍を有する方）",
  "deadline": "${OCR_DEADLINE_RULE}",
  "notes": "定員・抽選有無・注意事項など重要事項のみ50文字以内で簡潔に",
  "url": "画像内のQRコードが指すURL（QRコードがなければnull）"
}`;

/**
 * ポスター画像URLを受け取り OCR して JSON を返す（ハッシュキャッシュ対応）。
 * パイプライン: Tesseract（ローカル）→ RapidOCR（ローカル）→ Groq → OCR.space → Gemini
 */
async function ocrImage(imageUrl) {
  if (!imageUrl) return null;
  if (!await hasAnyOcrEngine()) return null;

  const dl = await downloadFile(imageUrl);
  if (!dl) return null;

  // ハッシュベースキャッシュ確認
  const hit = await lookupOcrCache(dl, { url: imageUrl, label: 'OCR', mode: 'full', isPdf: false });
  if (hit.hit) return hit.result;
  if (!dl.buf) return null;   // 304 なのにキャッシュが無い（通常起きない）→ 判断材料なし

  const prep = await prepareImageForOcr(dl.buf, dl.mime, 'OCR');
  const base64 = prep.buf.toString('base64');
  ocrStats.attempted++;   // キャッシュミス → 実際にOCRを走らせる

  // 1-2. ローカルOCR（RapidOCR 日本語 → Tesseract）
  let result = await localOcrStructured(prep.buf, 'full', 'OCR');

  // 3. Groq Vision
  if (!result && prep.ok && process.env.GROQ_API_KEY) {
    result = await callGroqOcr(base64, prep.mime, OCR_PROMPT, 'OCR');
  }
  // 4. OCR.space
  if (!result && prep.ok && process.env.OCR_SPACE_API_KEY) {
    const ocrSpaceText = await callOcrSpaceText(base64, prep.mime, 'OCR');
    if (ocrSpaceText) result = await structureOcrText(ocrSpaceText, 'full', 'ocrspace');
  }
  // 5. Gemini Flash
  if (!result && prep.ok && process.env.GEMINI_API_KEY) {
    result = await callGeminiOcr([
      { inline_data: { mime_type: prep.mime, data: base64 } },
      { text: OCR_PROMPT },
    ], 'OCR');
  }
  if (result) storeOcrResult(dl.hash, imageUrl, result);
  return result;
}

/**
 * OCR で生じやすい誤認識を修正する。
 * 醍 → 第（画数が近く混同されやすい）
 */
function fixOcrTitle(title) {
  if (!title) return title;
  // OCR誤認識を修正
  title = title.replace(/醍/g, '第');
  // 先頭・末尾のゴミ（Markdown記号・装飾・新着マーク等）を整形
  title = cleanEventTitle(title);

  // 非イベントテキストはタイトルにしない（null を返し呼び出し側でフォールバック）
  if (isJunkOrStubTitle(title)) return null;

  return title;
}

// ── PDF OCR（PDF 系地本の標準パターン） ────────────────────────
// PDF 運営地本（岩手・青森など）に使用。ev.url が .pdf のイベントを対象にする。

const PDF_OCR_PROMPT = `この自衛隊イベントのPDFから情報を抽出してください。
以下のJSONのみを返してください（説明文不要）。該当情報がない項目はnullにしてください。
{
  "title": "PDF${OCR_TITLE_RULE}",
  "place": "開催場所・会場名（施設名・住所など）",
  "time": "開催時間（例: 10:00～16:00）",
  "ageRequirement": "参加資格・対象者を簡潔に（例: 18歳〜32歳未満、日本国籍を有する方）",
  "deadline": "${OCR_DEADLINE_RULE}",
  "notes": "定員・抽選有無・注意事項など重要事項のみ50文字以内で簡潔に"
}`;

/**
 * PDF URL を受け取り OCR して JSON を返す（ハッシュキャッシュ対応）。
 * パイプライン:
 *   1. PDFテキスト直接抽出（テキストレイヤー）
 *   2. PDF→画像変換 → Tesseract（ローカル）
 *   3. PDF→画像変換 → RapidOCR（ローカル）
 *   4. PDF→画像変換 → Groq Vision（無料・高レート）
 *   5. OCR.space（無料API、1MB/3ページ制限内のみ）
 *   6. Mistral OCR（PDFネイティブ）
 *   7. Gemini Flash（フォールバック）
 */
async function ocrPdf(pdfUrl) {
  if (!pdfUrl) return null;

  const dl = await downloadFile(pdfUrl);
  if (!dl) return null;

  // ハッシュベースキャッシュ確認
  const hit = await lookupOcrCache(dl, { url: pdfUrl, label: 'PDF-OCR', mode: 'pdf', isPdf: true });
  if (hit.hit) return hit.result;

  if (dl.notModified) return null;

  const base64 = dl.buf.toString('base64');
  ocrStats.attempted++;   // キャッシュミス → 実際にOCRを走らせる
  let result = null;

  // 1. PDFテキスト直接抽出
  const pdfText = await extractPdfText(dl.buf);
  if (pdfText) {
    result = await structureOcrText(pdfText, 'pdf', 'pdftext');
    if (result) console.log(`[PDF-OCR] テキスト抽出成功（API不要）: ${pdfUrl.split('/').pop()}`);
  }

  // 2-3. PDF→画像 → ローカルOCR（RapidOCR 日本語 → Tesseract）
  let pages = null;
  if (!result) {
    pages = await pdfToImages(dl.buf, 2);
    result = await localOcrPdfPages(dl.buf, 'pdf', 'PDF-OCR', pages);
  }

  // 4. PDF→画像 → Groq Vision
  if (!result && process.env.GROQ_API_KEY) {
    const imgs = pages || await pdfToImages(dl.buf, 2);
    for (const imgBuf of imgs) {
      const imgBase64 = imgBuf.toString('base64');
      result = await callGroqOcr(imgBase64, 'image/jpeg', PDF_OCR_PROMPT, 'PDF-OCR(Groq)');
      if (result) { console.log(`[PDF-OCR] Groq Vision 成功: ${pdfUrl.split('/').pop()}`); break; }
    }
  }

  // 5. OCR.space（PDFネイティブ）
  if (!result && process.env.OCR_SPACE_API_KEY) {
    const ocrSpaceText = await callOcrSpaceText(base64, 'application/pdf', 'PDF-OCR(OCR.space)');
    if (ocrSpaceText) result = await structureOcrText(ocrSpaceText, 'pdf', 'ocrspace');
  }

  // 6. Mistral OCR（PDFネイティブ）
  if (!result) {
    result = await callMistralOcr(base64, 'application/pdf', 'PDF-OCR(Mistral)');
  }

  // 7. Gemini Flash（フォールバック）
  if (!result && process.env.GEMINI_API_KEY) {
    result = await callGeminiOcr([
      { inline_data: { mime_type: 'application/pdf', data: base64 } },
      { text: PDF_OCR_PROMPT },
    ], 'PDF-OCR(Gemini)');
  }

  if (result) storeOcrResult(dl.hash, pdfUrl, result);
  return result;
}

/**
 * ev.url が .pdf で終わるイベントに対して PDF OCR を実行し
 * タイトル・場所・時間等を補完して返す。
 *
 * PDF 運営地本（岩手・青森など）の標準 OCR パターン。
 * 新たに PDF 系地本を追加する際はこの関数を main() から呼ぶこと。
 */
async function enrichWithPdfOcr(events) {
  if (!await hasAnyOcrEngine()) {
    console.log('[PDF-OCR] 利用可能なOCRエンジンがないためスキップ');
    return events;
  }

  const targets = events.filter(e => e.url && e.url.endsWith('.pdf'));
  console.log(`[PDF-OCR] ${targets.length} 件の PDF を処理します`);
  const results = [];

  for (const ev of events) {
    if (!ev.url || !ev.url.endsWith('.pdf')) {
      results.push(ev);
      continue;
    }

    console.log(`[PDF-OCR] ${ev.title} (${ev.date})`);
    const ocr = await ocrPdf(ev.url);
    if (ocr) console.log(`  → title: ${ocr.title ?? '(変更なし)'}, place: ${ocr.place ?? '(変更なし)'}`);

    // OCRでタイトルが取れればそれを採用。取れなければ元タイトルを維持し、
    // 中身なしスタブ（「自衛隊○○地本イベント」等）は writeOutput の最終フィルタで除外する。
    results.push(ocr ? {
      ...ev,
      title:          (ocr.title          && fixOcrTitle(safeStr(ocr.title)))  || ev.title,
      place:          (safeStr(ocr.place))               || ev.place || '',
      time:           safeStr(ocr.time)                || ev.time  || '',
      ageRequirement: safeStr(ocr.ageRequirement)      || ev.ageRequirement || null,
      deadline:       safeStr(ocr.deadline)            || ev.deadline       || null,
      notes:          [ev.notes, ocr.notes].filter(Boolean).join('\n')       || null,
    } : ev);

    // 8秒待機（Gemini PDF-OCRのレート制限対策: 15RPM）
    await sleep(8000);
  }

  return results;
}

// ── チラシ全情報OCR（近畿WP系地本向け：PDF・画像両対応、date含む） ─────

const FLYER_OCR_PROMPT = `この自衛隊イベントのチラシ（PDF・画像）から情報を抽出してください。
以下のJSONのみを返してください（説明文不要）。該当情報がない項目はnullにしてください。
{
  "title": "チラシ${OCR_TITLE_RULE}",
  "date": "開催日（「令和X年Y月Z日（曜日）」の形式で。例: 令和8年6月15日（日））",
  "place": "開催場所・会場名（施設名のみ、住所不要）",
  "time": "開催時間（例: 10:00～16:00）",
  "ageRequirement": "参加資格・対象者を簡潔に（例: 18歳〜32歳未満）",
  "deadline": "${OCR_DEADLINE_RULE}",
  "notes": "定員・抽選有無・注意事項など重要事項のみ50文字以内"
}`;

/**
 * PDF または画像 URL を受け取り、全情報（date 含む）を OCR して JSON を返す。
 * ハッシュキャッシュ対応。
 * パイプライン:
 *   PDF  → テキスト抽出 → PDF→画像(Tesseract) → PDF→画像(RapidOCR) → PDF→画像(Groq) → OCR.space → Mistral → Gemini
 *   画像 → Tesseract → RapidOCR → Groq → OCR.space → Mistral → Gemini
 */
async function ocrFlyerFull(url) {
  if (!url || isExcludedSource({ url })) return null;
  const isPdf = /\.pdf(\?.*)?$/i.test(url);

  const dl = await downloadFile(url);
  if (!dl) return null;

  // ハッシュベースキャッシュ確認
  const hit = await lookupOcrCache(dl, { url, label: 'チラシOCR', mode: 'full', isPdf });
  if (hit.hit) return hit.result;

  if (dl.notModified) return null;

  const base64 = dl.buf.toString('base64');
  ocrStats.attempted++;   // キャッシュミス → 実際にOCRを走らせる
  let result = null;

  if (isPdf) {
    // 1. PDFテキスト直接抽出
    const pdfText = await extractPdfText(dl.buf);
    if (pdfText) {
      result = await structureOcrText(pdfText, 'full', 'pdftext');
      if (result) console.log(`[チラシOCR] PDFテキスト抽出成功（API不要）: ${url.split('/').pop()}`);
    }
    // 2-3. PDF→画像 → ローカルOCR（RapidOCR 日本語 → Tesseract）
    let pages = null;
    if (!result) {
      pages = await pdfToImages(dl.buf, 2);
      result = await localOcrPdfPages(dl.buf, 'full', 'チラシOCR-PDF', pages);
    }
    // 4. PDF→画像 → Groq Vision
    if (!result && process.env.GROQ_API_KEY) {
      const imgs = pages || await pdfToImages(dl.buf, 2);
      for (const imgBuf of imgs) {
        result = await callGroqOcr(imgBuf.toString('base64'), 'image/jpeg', FLYER_OCR_PROMPT, 'チラシOCR-PDF(Groq)');
        if (result) { console.log(`[チラシOCR] PDF+Groq 成功`); break; }
      }
    }
    // 5. OCR.space（PDFネイティブ）
    if (!result && process.env.OCR_SPACE_API_KEY) {
      const ocrSpaceText = await callOcrSpaceText(base64, 'application/pdf', 'チラシOCR-PDF(OCR.space)');
      if (ocrSpaceText) result = await structureOcrText(ocrSpaceText, 'full', 'ocrspace');
    }
    // 6. Mistral OCR（PDFネイティブ）
    if (!result) result = await callMistralOcr(base64, 'application/pdf', 'チラシOCR-PDF(Mistral)');
    // 7. Gemini Flash（フォールバック）
    if (!result && process.env.GEMINI_API_KEY) {
      result = await callGeminiOcr([
        { inline_data: { mime_type: 'application/pdf', data: base64 } },
        { text: FLYER_OCR_PROMPT },
      ], 'チラシOCR-PDF(Gemini)');
    }
  } else {
    const prep = await prepareImageForOcr(dl.buf, dl.mime, 'チラシOCR');
    const imgBase64 = prep.buf.toString('base64');
    // 2a-2b. ローカルOCR（RapidOCR 日本語 → Tesseract）
    result = await localOcrStructured(prep.buf, 'full', 'チラシOCR');
    // 2c. Groq Vision
    if (!result && prep.ok && process.env.GROQ_API_KEY) {
      result = await callGroqOcr(imgBase64, prep.mime, FLYER_OCR_PROMPT, 'チラシOCR(Groq)');
    }
    // 2d. OCR.space
    if (!result && prep.ok && process.env.OCR_SPACE_API_KEY) {
      const ocrSpaceText = await callOcrSpaceText(imgBase64, prep.mime, 'チラシOCR(OCR.space)');
      if (ocrSpaceText) result = await structureOcrText(ocrSpaceText, 'full', 'ocrspace');
    }
    // 2e. Mistral OCR（画像）
    if (!result && prep.ok) {
      result = await callMistralOcr(imgBase64, prep.mime, 'チラシOCR(Mistral)');
    }
    // 2f. Gemini Flash
    if (!result && prep.ok && process.env.GEMINI_API_KEY) {
      result = await callGeminiOcr([
        { inline_data: { mime_type: prep.mime, data: imgBase64 } },
        { text: FLYER_OCR_PROMPT },
      ], 'チラシOCR(Gemini)');
    }
  }

  if (result) storeOcrResult(dl.hash, url, result);
  return result;
}

/**
 * _flyerUrl を持つスタブイベントに対してチラシOCRを実行し、
 * date・title・place 等を補完して返す。date が取れないまたは過去の場合は除外。
 * 近畿WP系地本（三重・滋賀・奈良・和歌山）向け。
 */
async function enrichFromFlyer(events, prefLabel) {
  const results = [];
  const ocrReady = await hasAnyOcrEngine();
  for (const ev of events) {
    if (!ev._flyerUrl) {
      results.push(ev);
      continue;
    }
    if (!ocrReady) {
      // OCRエンジンなし → スタブは捨てる
      continue;
    }
    console.log(`[${prefLabel} チラシOCR] ${ev.title}`);
    const ocr = await ocrFlyerFull(ev._flyerUrl);
    // 2秒待機（Groq画像OCR: 30RPM対応。PDFはGeminiのため8秒は enrichWithPdfOcr 側で行う）
    await sleep(2000);
    if (!ocr || !ocr.date) {
      console.log(`  → 日付取得失敗: スキップ`);
      continue;
    }

    // OCR日付を解析（表記ゆれ吸収は lib/ocrDate.js に集約）
    const parsedOcrDate = parseOcrDate(ocr.date);
    const dateStr = parsedOcrDate ? parsedOcrDate.dateStr : '';
    const weekday = parsedOcrDate ? parsedOcrDate.weekday : '';

    if (!dateStr || isPast(dateStr)) {
      console.log(`  → 過去またはスキップ: ${ocr.date}`);
      continue;
    }

    const { _flyerUrl, ...baseEv } = ev;
    const title   = (ocr.title && fixOcrTitle(safeStr(ocr.title))) || ev.title;
    const idBase  = ev.id.split('-')[0];  // 例: 'na', 'mi', 'sh', 'wk'
    results.push({
      ...baseEv,
      id:             `${idBase}-${dateStr.replace(/-/g, '')}-${titleHash(dateStr, title)}`,
      date:           dateStr,
      weekday,
      title,
      place:          (safeStr(ocr.place))          || '',
      time:           safeStr(ocr.time)           || '',
      ageRequirement: safeStr(ocr.ageRequirement) || null,
      deadline:       safeStr(ocr.deadline)       || null,
      notes:          ocr.notes || null,
      category:       guessCategory(toHalfWidth(title)),
      tag:            guessTag(title),
    });
    console.log(`  → ${dateStr} ${title.substring(0, 30)}`);
  }
  return results;
}

// 栃木専用: 全イベント情報（日付・場所含む）を画像から抽出するプロンプト
const OCR_PROMPT_FULL = `この自衛隊イベントのポスター画像から情報を抽出してください。
以下のJSONのみを返してください（説明文不要）。該当情報がない項目はnullにしてください。
{
  "title": "ポスター${OCR_TITLE_RULE}",
  "date": "開催日（「令和X年Y月Z日（曜日）」の形式で。例: 令和8年5月19日（火））",
  "place": "開催場所・見学先の名称",
  "time": "開催時間（例: 10:00～16:00）",
  "ageRequirement": "参加資格・対象者を簡潔に（例: 中学生以上33歳未満、日本国籍を有する方）",
  "deadline": "${OCR_DEADLINE_RULE}",
  "notes": "定員・抽選有無・注意事項など重要事項のみ50文字以内で簡潔に"
}`;

/**
 * 画像 1 枚から全イベント情報（日付・場所含む）を OCR する（栃木・富山・兵庫用）。
 * ハッシュキャッシュ対応。Tesseract → RapidOCR → Groq → OCR.space → Gemini の順で試みる。
 */
async function ocrImageFull(imageUrl) {
  if (!imageUrl) return null;

  const dl = await downloadFile(imageUrl);
  if (!dl) return null;

  // ハッシュベースキャッシュ確認
  const hit = await lookupOcrCache(dl, { url: imageUrl, label: 'OCR-FULL', mode: 'full', isPdf: false });
  if (hit.hit) return hit.result;
  if (!dl.buf) return null;   // 304 なのにキャッシュが無い（通常起きない）→ 判断材料なし

  const prep = await prepareImageForOcr(dl.buf, dl.mime, 'OCR-FULL');
  const base64 = prep.buf.toString('base64');
  ocrStats.attempted++;   // キャッシュミス → 実際にOCRを走らせる

  // 1-2. ローカルOCR（RapidOCR 日本語 → Tesseract）
  let result = await localOcrStructured(prep.buf, 'full', 'OCR-FULL');

  // 3. Groq Vision
  if (!result && prep.ok && process.env.GROQ_API_KEY) {
    result = await callGroqOcr(base64, prep.mime, OCR_PROMPT_FULL, 'OCR-FULL');
  }
  // 4. OCR.space
  if (!result && prep.ok && process.env.OCR_SPACE_API_KEY) {
    const ocrSpaceText = await callOcrSpaceText(base64, prep.mime, 'OCR-FULL(OCR.space)');
    if (ocrSpaceText) result = await structureOcrText(ocrSpaceText, 'full', 'ocrspace');
  }
  // 5. Gemini Flash
  if (!result && prep.ok && process.env.GEMINI_API_KEY) {
    result = await callGeminiOcr([
      { inline_data: { mime_type: prep.mime, data: base64 } },
      { text: OCR_PROMPT_FULL },
    ], 'OCR-FULL');
  }

  if (result) storeOcrResult(dl.hash, imageUrl, result);
  return result;
}

/**
 * OCR結果をイベントオブジェクトにマージする。
 * - title: OCR が取得できた場合のみ上書き
 * - ageRequirement / deadline: OCR 優先、元データが既にあれば保持
 * - notes: OCR と元データを結合
 */
function mergeOcr(ev, ocr) {
  if (!ocr) return ev;
  // QRコードURLは既存URLが空の場合のみ採用
  const ocrUrl = (!ev.url && ocr.url && ocr.url.startsWith('http')) ? ocr.url.trim() : ev.url;
  return {
    ...ev,
    // HTMLパース済みタイトルを優先し、OCRタイトルは未取得時のみ補完
    title:          ev.title || (ocr.title && fixOcrTitle(safeStr(ocr.title))) || '',
    // HTMLパース済みの place を優先し、空の場合のみ OCR で補完
    // （writeOutput の cleanPlaceText / splitPlaceAddress が最終整形する）
    place:          ev.place || safeStr(ocr.place) || '',
    time:           safeStr(ocr.time)           || ev.time  || '',
    ageRequirement: safeStr(ocr.ageRequirement) || ev.ageRequirement || null,
    deadline:       safeStr(ocr.deadline)       || ev.deadline       || null,
    notes: [ev.notes, ocr.notes].filter(Boolean).join('\n') || null,
    url:            ocrUrl,
  };
}

/**
 * OCR 結果を個別イベントオブジェクトの配列に展開する。
 *
 * Groq llama-4-scout は1枚の画像に複数イベントが含まれる場合、
 * フィールド値を配列で返すことがある（例: title/date/place が同じ長さの配列）。
 * また、モデルによってはオブジェクト配列 [{...}, {...}] を返す場合もある。
 *
 * この関数はどちらの形式も受け取り、常に個別オブジェクトの配列として返す。
 * スカラー値の場合は要素1つの配列として返す。
 *
 * @param {Object|Object[]|null} ocr - callGroqOcr / callGeminiOcr の戻り値
 * @returns {Object[]} 正規化された個別イベントオブジェクトの配列
 */
function expandOcrResult(ocr) {
  if (!ocr) return [];

  // モデルがオブジェクト配列 [{...}, {...}] で返した場合
  if (Array.isArray(ocr)) {
    return ocr.filter(item => item && typeof item === 'object');
  }

  const isArr = (v) => Array.isArray(v);

  // 全フィールドがスカラー → そのまま1件として返す
  if (!isArr(ocr.title) && !isArr(ocr.date) && !isArr(ocr.place)) {
    return [ocr];
  }

  // フィールド値が配列の場合: 最大長を決定してインデックスでzipする
  const len = Math.max(
    isArr(ocr.title) ? ocr.title.length : 1,
    isArr(ocr.date)  ? ocr.date.length  : 1,
    isArr(ocr.place) ? ocr.place.length : 1,
  );

  const results = [];
  for (let i = 0; i < len; i++) {
    results.push({
      title:          isArr(ocr.title)          ? (ocr.title[i]          ?? null) : ocr.title,
      date:           isArr(ocr.date)            ? (ocr.date[i]           ?? null) : ocr.date,
      place:          isArr(ocr.place)           ? (ocr.place[i]          ?? null) : ocr.place,
      time:           isArr(ocr.time)            ? (ocr.time[i]           ?? null) : ocr.time,
      ageRequirement: isArr(ocr.ageRequirement)  ? (ocr.ageRequirement[i] ?? null) : ocr.ageRequirement,
      deadline:       isArr(ocr.deadline)        ? (ocr.deadline[i]       ?? null) : ocr.deadline,
      notes:          isArr(ocr.notes)           ? (ocr.notes[i]          ?? null) : ocr.notes,
      url:            isArr(ocr.url)             ? (ocr.url[i]            ?? null) : ocr.url,
    });
  }
  return results;
}

/** URL が画像ファイル（jpg/jpeg/png/gif/webp）を指しているか判定 */
function isImageUrl(url) {
  if (!url) return false;
  return /\.(jpe?g|png|gif|webp)\s*$/i.test(url.split('?')[0].trimEnd());
}

/**
 * イベント配列に対して順番に OCR を実行し、結果をマージして返す。
 * - ev.imageUrl が設定されている場合: imageUrl を使用（url はそのまま保持）
 * - ev.imageUrl が未設定で ev.url が画像ファイルの場合: url を画像として使用し、url は null に
 * 失敗したイベントは元データのまま保持する。
 */
async function enrichWithOcr(events) {
  if (!await hasAnyOcrEngine()) {
    console.log('[OCR] 利用可能なOCRエンジンがないためスキップ');
    return events;
  }

  const targets = events.filter(e => e.imageUrl || isImageUrl(e.url));
  if (targets.length === 0) return events;
  console.log(`[OCR] ${targets.length} 件の画像を処理します`);
  const results = [];

  for (const ev of events) {
    // imageUrl 優先。なければ url が画像ファイルの場合に使用
    const imgUrl = ev.imageUrl || (isImageUrl(ev.url) ? ev.url : null);
    if (!imgUrl) {
      results.push(ev);
      continue;
    }

    console.log(`[OCR] ${ev.title} (${ev.date})`);
    const ocr = await ocrImage(imgUrl);
    if (ocr) console.log(`  → deadline: ${ocr.deadline ?? 'なし'}, age: ${ocr.ageRequirement ?? 'なし'}`);

    // url が画像ファイル直リンクだった場合は null にして公式ページとして開かれないようにする
    const cleanUrl = ev.imageUrl ? ev.url : null;
    results.push({ ...mergeOcr(ev, ocr), url: cleanUrl });

    // 2秒待機（Groq: 30RPM、キャッシュヒット時はほぼ即時）
    await sleep(2000);
  }

  return results;
}

// ── ユーティリティ ────────────────────────────────────────────

/** 現在の日本時間を "YYYY/MM/DD HH:mm" 形式で返す */
function nowJST() {
  return new Date().toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).replace(/\//g, '/').replace(',', '');
}

/** 指定ミリ秒待機 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/** Cloudflare チャレンジページかどうかを判定 */
function isChallengeTitle(title) {
  return title.includes('しばらくお待ちください')
    || title.includes('Just a moment')
    || title.includes('Attention Required');
}

// ── Playwright ブラウザ設定 ──────────────────────────────────

// ブラウザコンテキストは lib/accessPolicy.js の createScraperContext（名乗り付き・画像等を読まない）。
// 以前の「ボット検知を回避するステルス設定」（偽の UA・navigator.webdriver の書き換え等）は 2026-11-23 に廃止した。

// ── スクレイピング本体 ───────────────────────────────────────

/**
 * 神奈川イベントページが正常に取得できたか構造で判定する。
 * Cloudflare チャレンジ/ブロックページ（HTTP 200 で返ることもある）は
 * 「イベント一覧」見出しを持たないため、これで本物のページと区別できる。
 * これにより、ブロック時に 0 件で既存データを上書きする事故を防ぐ。
 */
function hasKanagawaEventStructure($) {
  let found = false;
  $('h3, H3').each((_i, el) => {
    if ($(el).text().includes('イベント一覧')) { found = true; return false; }
  });
  return found;
}

/**
 * 神奈川地本ページを取得・パース
 * Shift_JIS ページのため、レスポンスバイト列を iconv-lite でデコードする。
 */
async function fetchKanagawa(context) {
  console.log(`[神奈川] アクセス: ${URLS.kanagawa}`);

  // ── Playwright で試みる（Cloudflare チャレンジを通過させる）──
  const page = await context.newPage();
  try {
    await page.goto(URLS.kanagawa, {
      waitUntil: 'networkidle',   // Cloudflare JS チャレンジ完了まで待つ
      timeout:   60_000,
    });

    // チャレンジ後の追加待機
    await page.waitForTimeout(3000);

    const html  = await page.content();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
    console.log(`[神奈川] page title: ${title.trim().substring(0, 70)}`);

    if (isChallengeTitle(title)) throw new Error(`Cloudflare challenge: ${title.trim()}`);

    const $ = cheerio.load(html, { decodeEntities: false });
    // イベント一覧の構造が無ければチャレンジ/ブロックページとみなし fetch へ
    if (!hasKanagawaEventStructure($)) {
      throw new Error('イベント一覧の構造が見つかりません（チャレンジ/ブロックの可能性）');
    }
    const events = parseKanagawa($);
    console.log(`[神奈川] ${events.length} 件取得 (Playwright)`);
    return events;
  } catch (err) {
    console.warn(`[神奈川] Playwright 失敗: ${err.message} → fetch にフォールバック`);
  } finally {
    await page.close();
  }

  // ── native fetch + iconv フォールバック ──
  const res = await fetchWithTimeout(URLS.kanagawa, {
    headers: {
      'User-Agent':      USER_AGENT,
      'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
      'Referer':         'https://www.mod.go.jp/',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buffer = await res.arrayBuffer();
  const html   = iconv.decode(Buffer.from(buffer), 'Shift_JIS');
  const $ = cheerio.load(html, { decodeEntities: false });
  // fetch フォールバックでもチャレンジページ（イベント一覧構造なし）なら
  // 0 件で既存データを上書きしないよう例外にして前回データを維持させる
  if (!hasKanagawaEventStructure($)) {
    throw new Error('fetch でもイベント一覧構造を取得できず（Cloudflare 403/チャレンジの可能性）');
  }
  const events = parseKanagawa($);
  console.log(`[神奈川] ${events.length} 件取得 (fetch fallback)`);
  return events;
}

/**
 * 東京地本イベントを取得・パース（2026年新サイト構造）。
 * 旧 /pco/tokyo/<office>/event.html は廃止(404)。現在のイベントは
 * event2/calendar.js の `const EVENTS` に集約されているため、これを取得して解析する。
 * 取得は素の fetch（ブラウザUA）→失敗時 Playwright(同一コンテキストのcf_clearance活用)。
 */
async function fetchTokyo(context) {
  const { parseTokyoCalendar, CALENDAR_URL } = require('./parsers/tokyoCalendar');
  console.log(`[東京] アクセス: ${CALENDAR_URL}`);

  let js = '';
  try {
    const res = await fetchWithTimeout(CALENDAR_URL, {
      headers: {
        'User-Agent':      USER_AGENT,
        'Accept':          '*/*',
        'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
        'Referer':         'https://www.mod.go.jp/pco/tokyo/event2/index.html',
      },
    });
    if (res.ok) js = await res.text();
  } catch (e) {
    console.warn(`[東京] fetch 失敗: ${e.message} → Playwright にフォールバック`);
  }

  if (!js) {
    const page = await context.newPage();
    try {
      await page.goto('https://www.mod.go.jp/pco/tokyo/event2/index.html', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      // このコールバックはブラウザ側で実行される。Node 側の fetchWithTimeout は
      // 参照できないため、ブラウザの fetch にタイムアウトを直接付ける
      // （ここで Node 側の関数を呼ぶと毎回 ReferenceError → 空文字になり、
      //   Playwright フォールバックが機能しない）。
      js = await page.evaluate(async (u) => {
        try {
          const r = await fetch(u, { signal: AbortSignal.timeout(45_000) });
          return r.ok ? await r.text() : '';
        } catch { return ''; }
      }, CALENDAR_URL);
    } finally {
      await page.close();
    }
  }

  const events = parseTokyoCalendar(js);
  console.log(`[東京] ${events.length} 件取得 (calendar.js)`);
  // 0件は構造変化/取得失敗の可能性 → 例外にして前回データを維持（誤って空にしない）
  if (events.length === 0) throw new Error('東京 calendar.js から 0 件（取得失敗 or 構造変化）');
  await enrichTokyoFromOfficePages(events, context);
  return events;
}

/**
 * 東京: calendar.js に時刻が無いイベントは、リンク先の事務所ページ（koutou/index.html 等）の
 * イベント表から時刻を補う。ページは1回ずつだけ取得する。取得に失敗しても何もしない
 * （時刻は空のまま → writeOutput の前回値保護・チラシ OCR が補う）。
 */
async function enrichTokyoFromOfficePages(events, context) {
  const { extractOfficePageDetails } = require('./parsers/tokyoCalendar');
  const byPage = new Map();
  for (const ev of events) {
    if (ev.time || !/^https?:\/\//.test(ev.url || '')) continue;
    const page = ev.url.split('#')[0];
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push(ev);
  }
  let filled = 0;
  // calendar.js の link は index.html#1019 だが、詳細の表は同じ階層の event.html にある
  // （2026-09 江東: index.html はお知らせ一覧のみ）。両方を順に見る。
  const pagesToTry = [];
  for (const [linkPage, list] of byPage) {
    const sibling = linkPage.replace(/[^/]*$/, 'event.html');
    // 共通カレンダー event2/index.html に event.html は存在しない。
    const candidates = new URL(linkPage).pathname === '/pco/tokyo/event2/index.html'
      ? [linkPage] : [linkPage, sibling];
    for (const page of [...new Set(candidates)]) pagesToTry.push([page, list]);
  }
  for (const [page, all] of pagesToTry.slice(0, 30)) {
    const list = all.filter(ev => !ev.time);
    if (!list.length) continue;
    try {
      const res = await fetchWithTimeout(page, {
        headers: {
          'User-Agent':      USER_AGENT,
          'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
          'Referer':         'https://www.mod.go.jp/pco/tokyo/event2/index.html',
        },
      });
      // mod.go.jp の HTML は素の fetch だと 403 になることがあるため、Playwright で取り直す
      const $ = res.ok
        ? cheerio.load(await res.text(), { decodeEntities: false })
        : (context ? await fetchPagePlaywright(context, page) : null);
      if (!$) continue;
      for (const ev of list) {
        const d = extractOfficePageDetails($, ev);
        if (d && d.time) { ev.time = d.time; filled++; }
      }
    } catch { /* 事務所ページが読めなくても本体は続行 */ }
    await sleep(1000);
  }
  if (byPage.size) console.log(`[東京] 事務所ページから時刻を補完: ${filled} 件（対象ページ ${byPage.size}）`);
}

/**
 * メインページのイベントとサブページ（採用説明会等）のイベントをマージする。
 * サブページ取得が失敗（subOk=false）または0件の場合は、前回 events.json に
 * あったサブページ由来イベント（メインに無く未来日付のもの）を維持することで、
 * Cloudflare 等の間欠的失敗でサブページ分のイベントが消えるのを防ぐ。
 */
function mergeSubpageEvents(main, sub, subOk, prefKey, label) {
  const mainIds = new Set(main.map(e => e.id));
  let extra = sub.filter(e => !mainIds.has(e.id));

  if (!subOk || sub.length === 0) {
    try {
      const prevAll   = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
      const prevExtra = (prevAll[prefKey] || [])
        .filter(e => !mainIds.has(e.id) && e.date && !isPast(e.date));
      if (prevExtra.length > extra.length) {
        console.warn(`[${label}] サブページ取得失敗/0件 → 前回のサブページ ${prevExtra.length}件を維持`);
        extra = prevExtra;
      }
    } catch { /* events.json 未存在は無視 */ }
  }

  const seen   = new Set(mainIds);
  const merged = [...main];
  for (const ev of extra) {
    if (!seen.has(ev.id)) { seen.add(ev.id); merged.push(ev); }
  }
  console.log(`[${label}] 合計 ${merged.length} 件（メイン ${main.length} + サブ ${extra.length}）`);
  return merged.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 埼玉地本ページを取得・パース。
 * `/event/`（一般イベント）に加え、`/job-fair/`（各事務所の採用説明会情報）も
 * 取得してマージする。説明会ページは同一の section.subSec 構造のため
 * parseSaitama を baseUrl 切り替えで共用する。
 */
async function fetchSaitama(context) {
  const main = await fetchHtmlPref(context, '埼玉', URLS.saitama, parseSaitama);

  // 採用説明会情報（各事務所の説明会イベント）。失敗時は前回分を維持。
  let jobFair = [];
  let jobFairOk = false;
  try {
    await sleep(BETWEEN_PAGES_MS);
    jobFair = await fetchHtmlPref(
      context, '埼玉(説明会)', URLS.saitamaJobFair,
      $ => parseSaitama($, URLS.saitamaJobFair),
    );
    jobFairOk = true;
  } catch (err) {
    console.warn(`[埼玉] 説明会ページ取得失敗: ${err.message}`);
  }

  return mergeSubpageEvents(main, jobFair, jobFairOk, 'saitama', '埼玉');
}

/** 共通: HTML ページを Playwright → fetch の順で取得してパーサーに渡す */
/**
 * パース結果の健全性を確認する。本文に今日以降の日付が並んでいるのに 0 件なら
 * パーサー失敗（ページ構造の変更）として例外を投げ、呼び出し側（地本ループ）で
 * 「取得失敗＝前回データ維持」に乗せる。HTTP 200 で 0 件＝正常 とはみなさない。
 */
/**
 * パーサー失敗の疑いがあったページの HTML を残す（2026-11-24）。
 * 公式サイトはこの実行環境（GitHub Actions）以外からは取得できないことがあるため、ページ構造の変更に
 * パーサーを追従させるときの材料を、取得済みの HTML から作る（追加のアクセスはしない）。
 * scrape.yml が scraper/parser-failures/ を実行の成果物（短期保存）として上げる。公開サイトには出さない。
 */
const PARSER_FAILURE_DIR = path.join(__dirname, 'parser-failures');
function saveParserFailureHtml(prefLabel, $) {
  try {
    fs.mkdirSync(PARSER_FAILURE_DIR, { recursive: true });
    const name = String(prefLabel).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'unknown';
    fs.writeFileSync(path.join(PARSER_FAILURE_DIR, `${name}.html`), $.html());
    console.log(`[${prefLabel}] ページの HTML を parser-failures/${name}.html に保存しました（パーサー修正用）`);
  } catch (err) {
    console.warn(`[${prefLabel}] HTML の保存に失敗: ${err.message}`);
  }
}

function assertParseHealthy(prefLabel, $, events) {
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const text = $('body').text();
  const h = parserHealth.assessParseResult({ text, eventCount: events.length, today });
  console.log(`[${prefLabel}] 診断: 本文の今日以降の日付 ${h.futureDateMarkers} 件 / 取得 ${h.parsedEvents} 件`);
  if (!h.ok) {
    saveParserFailureHtml(prefLabel, $);
    throw new Error(`パーサー失敗の疑い: ${h.reason}`);
  }
}

async function fetchHtmlPref(context, prefLabel, url, parserFn) {
  console.log(`[${prefLabel}] アクセス: ${url}`);
  const page = await context.newPage();
  try {
    // domcontentloaded: HTML 取得後すぐに waitForFunction でチャレンジ解決を待つ
    // → 解決できなければ 30 秒でタイムアウトしてフォールバックに移行（素早い失敗）
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });

    // Cloudflare チャレンジページ（英語・日本語）のタイトルが消えるまで最大 90 秒待つ
    // 神奈川の cf_clearance クッキーが同一コンテキストで引き継がれるため
    // 後続ページのチャレンジも 90 秒以内に突破できる
    try {
      await page.waitForFunction(
        () => {
          const t = document.title;
          return t.length > 0
            && !t.includes('Just a moment')
            && !t.includes('Attention Required')
            && !t.includes('しばらくお待ちください');
        },
        { timeout: 90_000 }
      );
    } catch { /* チャレンジなし or タイムアウト → そのまま続行 */ }

    await page.waitForTimeout(2000);

    const html  = await page.content();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '(no title)';
    console.log(`[${prefLabel}] page title: ${title.trim().substring(0, 70)}`);

    // チャレンジページのままなら前回データ保持のためエラーを投げる
    if (isChallengeTitle(title)) throw new Error(`Cloudflare challenge: ${title.trim()}`);

    const $      = cheerio.load(html, { decodeEntities: false });
    const subSec = $('section.subSec').length;
    const postH3 = $('div.post h3').length;
    console.log(`[${prefLabel}] selectors: section.subSec=${subSec} div.post-h3=${postH3}`);
    const events = parserFn($);
    console.log(`[${prefLabel}] ${events.length} 件取得 (Playwright)`);
    assertParseHealthy(prefLabel, $, events);
    return markSourcePage(events, url);
  } catch (err) {
    console.warn(`[${prefLabel}] Playwright 失敗: ${err.message} → fetch にフォールバック`);
  } finally {
    await page.close();
  }

  const res = await fetchWithTimeout(url, {
    headers: {
      'User-Agent':      USER_AGENT,
      'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
      'Referer':         'https://www.mod.go.jp/',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html   = await res.text();
  const $      = cheerio.load(html, { decodeEntities: false });
  const events = parserFn($);
  console.log(`[${prefLabel}] ${events.length} 件取得 (fetch fallback)`);
  assertParseHealthy(prefLabel, $, events);
  return markSourcePage(events, url);
}

/**
 * 個別のリンクが無いイベントに、そのイベントを読み取ったページ（取得元）の URL を source_page として残す（2026-11-27）。
 * writeOutput が「url が空のときだけ」url に入れる。url に直接入れないのは、取得後に ev.url を詳細ページとして
 * 開きに行く地本（愛知）があり、一覧ページを詳細として読んでしまうため。
 * 公式URLが無いと個別ページが検索対象外（noindex）・Event 構造化データの対象外になり、正規のイベントが検索に出なかった。
 */
function markSourcePage(events, url) {
  if (!Array.isArray(events) || !/^https?:\/\//.test(String(url || ''))) return events;
  for (const ev of events) if (ev && !ev.url && !ev.source_page) ev.source_page = url;
  return events;
}

const fetchGunma     = (ctx) => fetchHtmlPref(ctx, '群馬', URLS.gunma,     parseGunma);
const fetchChiba     = (ctx) => fetchHtmlPref(ctx, '千葉', URLS.chiba,     parseChiba);

/**
 * 茨城地本: event.html（一般イベント）に加え、setsumeikai.html（各事務所の
 * 採用説明会スケジュール表）も取得してマージする。
 */
async function fetchIbaraki(context) {
  const main = await fetchHtmlPref(context, '茨城', URLS.ibaraki, parseIbaraki);

  let setsu = [];
  let setsuOk = false;
  try {
    await sleep(BETWEEN_PAGES_MS);
    setsu = await fetchHtmlPref(
      context, '茨城(説明会)', URLS.ibarakiSetsumeikai, parseIbarakiSetsumeikai,
    );
    setsuOk = true;
  } catch (err) {
    console.warn(`[茨城] 説明会ページ取得失敗: ${err.message}`);
  }

  return mergeSubpageEvents(main, setsu, setsuOk, 'ibaraki', '茨城');
}
// 近畿地本（HTML スクレイピング）
/**
 * 京都地本: kouhoushitsu（イベント）に加え、boshuka/jieikan/setsumeikai.html
 * （各事務所の募集採用説明会）も取得してマージする。
 */
async function fetchKyoto(context) {
  const main = await fetchHtmlPref(context, '京都', URLS.kyoto, parseKyoto);
  let setsu = [], setsuOk = false;
  try {
    await sleep(BETWEEN_PAGES_MS);
    setsu = await fetchHtmlPref(context, '京都(説明会)', URLS.kyotoSetsumeikai, parseKyotoSetsumeikai);
    setsuOk = true;
  } catch (err) {
    console.warn(`[京都] 説明会ページ取得失敗: ${err.message}`);
  }
  return mergeSubpageEvents(main, setsu, setsuOk, 'kyoto', '京都');
}
/**
 * 大阪地本: experience/event.html（体験イベント）に加え、
 * recruit/session/menu.html（各事務所の募集説明会）も取得してマージする。
 */
async function fetchOsaka(context) {
  const main = await fetchHtmlPref(context, '大阪', URLS.osaka, parseOsaka);
  let setsu = [], setsuOk = false;
  try {
    await sleep(BETWEEN_PAGES_MS);
    setsu = await fetchHtmlPref(context, '大阪(説明会)', URLS.osakaSession, parseOsakaSession);
    setsuOk = true;
  } catch (err) {
    console.warn(`[大阪] 説明会ページ取得失敗: ${err.message}`);
  }
  return mergeSubpageEvents(main, setsu, setsuOk, 'osaka', '大阪');
}
// 東北地本（HTML スクレイピング）
const fetchMiyagi    = (ctx) => fetchHtmlPref(ctx, '宮城', URLS.miyagi,    parseMiyagi);
const fetchAomori    = (ctx) => fetchHtmlPref(ctx, '青森', URLS.aomori,    parseAomori);
const fetchIwate     = (ctx) => fetchHtmlPref(ctx, '岩手', URLS.iwate,     parseIwate);
const fetchYamagata  = (ctx) => fetchHtmlPref(ctx, '山形', URLS.yamagata,  parseYamagata);
const fetchFukushima = (ctx) => fetchHtmlPref(ctx, '福島', URLS.fukushima, parseFukushima);
// 中部地本（HTML スクレイピング）
const fetchNiigata   = (ctx) => fetchHtmlPref(ctx, '新潟', URLS.niigata,   parseNiigata);
const fetchIshikawa  = (ctx) => fetchHtmlPref(ctx, '石川', URLS.ishikawa,  parseIshikawa);
const fetchFukui     = (ctx) => fetchHtmlPref(ctx, '福井', URLS.fukui,     parseFukui);
const fetchYamanashi = (ctx) => fetchHtmlPref(ctx, '山梨', URLS.yamanashi, parseYamanashi);
const fetchGifu      = (ctx) => fetchHtmlPref(ctx, '岐阜', URLS.gifu,      parseGifu);
async function fetchAichi(ctx) {
  // カレンダーページから基本情報を取得
  const events = await fetchHtmlPref(ctx, '愛知', URLS.aichi, parseAichi);

  // URL を持つイベントの詳細ページから place/time を補完
  let enriched = 0;
  for (const ev of events) {
    if (!ev.url || ev.place) continue;
    try {
      const page = await ctx.newPage();
      try {
        await page.goto(ev.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForTimeout(1500);
        const html = await page.content();
        const $ = cheerio.load(html, { decodeEntities: false });
        const detail = parseAichiDetail($);
        if (detail.place) { ev.place = detail.place; enriched++; }
        if (detail.time)  { ev.time  = detail.time; }
      } finally {
        await page.close();
      }
    } catch {
      // 詳細取得失敗は無視（place は空文字のまま）
    }
  }
  if (enriched > 0) console.log(`[愛知] 詳細ページから place 補完: ${enriched}件`);
  return events;
}
const fetchShizuoka  = (ctx) => fetchHtmlPref(ctx, '静岡', URLS.shizuoka,  parseShizuoka);

/**
 * 広島: カレンダー（calendarEvents JSON）から一覧を取得し、
 * place が空のイベントは WP 詳細ページ（events/NNNN/）本文の
 * 「場所▶…」「場所：…」行から place / time を補完する。
 */
async function fetchHiroshima(ctx) {
  const events = await fetchHtmlPref(ctx, '広島', URLS.hiroshima, parseHiroshima);

  let enriched = 0;
  for (const ev of events) {
    if (!ev.url || ev.place || !/\/events\/\d+/.test(ev.url)) continue;
    try {
      const page = await ctx.newPage();
      try {
        await page.goto(ev.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await page.waitForTimeout(1500);
        const html = await page.content();
        const $ = cheerio.load(html, { decodeEntities: false });
        const detail = parseHiroshimaDetail($);
        if (detail.place) { ev.place = detail.place; enriched++; }
        if (detail.time && !ev.time) ev.time = detail.time;
      } finally {
        await page.close();
      }
    } catch {
      // 詳細取得失敗は無視（place は空文字のまま）
    }
  }
  if (enriched > 0) console.log(`[広島] 詳細ページから place 補完: ${enriched}件`);
  return events;
}

/**
 * 札幌地本: 4 つのサブページを順番に取得し、イベントを統合して返す。
 */
async function fetchSapporo(context) {
  console.log('[札幌] 4 サブページを取得中...');
  const subPages = [
    { url: URLS.sapporo_station, cat: '一般公開', id: 'st' },
    { url: URLS.sapporo_naval,   cat: '一般公開', id: 'nv' },
    { url: URLS.sapporo_concert, cat: '演奏会',   id: 'co' },
    { url: URLS.sapporo_other,   cat: 'イベント', id: 'ot' },
  ];
  const state  = { counter: 0 };
  const allEvs = [];

  for (const sp of subPages) {
    try {
      // 札幌イベントページは通常ブラウザ実行時に本文表が取れないことがある。
      // 兵庫で実証済みの document-only 方式を使い、静的HTMLだけを1回取得する。
      const $ = await fetchStaticDocumentOnce(
        context,
        `札幌(${sp.id})`,
        sp.url,
      );
      const evs = parseSapporoPage($, sp.cat, sp.id, state, sp.url);
      console.log(`[札幌] ${sp.url.split('/').pop()} → ${evs.length} 件 (document-only)`);
      allEvs.push(...evs);
    } catch (err) {
      console.warn(`[札幌] ${sp.url} 失敗: ${err.message.substring(0, 90)}`);
    }
    // 同一ホスト4ページを連続取得しない。
    await sleep(3000);
  }

  const seen = new Set();
  const result = allEvs
    .filter(e => { const k = `${e.date}-${e.title}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.date.localeCompare(b.date));
  console.log(`[札幌] 合計 ${result.length} 件`);
  return result;
}

/**
 * 帯広地本: イベントカレンダーの静的HTML表だけを低負荷で取得する。
 * ページ全体には募集期限等の将来日付も含まれるため、汎用の本文日付健全性判定は使わない。
 * イベント表が存在して正常解析できた結果が0件なら「現在将来イベントなし」として正常扱いする。
 */
async function fetchObihiro(context) {
  const $ = await fetchStaticDocumentOnce(context, '帯広', URLS.obihiro);
  const tableCount = $('#col_main table, .conteiner table, table').length;
  if (tableCount === 0) throw new Error('イベント表が見つかりません（ページ構造変更の疑い）');
  const events = parseObihiro($);
  console.log(`[帯広] ${events.length} 件取得 (document-only / event tables=${tableCount})`);
  return events;
}

/**
 * 秋田地本: Google カレンダー iCal 2 本を fetch して統合する。
 */
async function fetchAkita() {
  console.log('[秋田] Google Calendar iCal 取得...');
  const fetchIcal = async (url) => {
    const res = await fetchWithTimeout(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/calendar, */*' },
    });
    if (!res.ok) { console.warn(`[秋田] iCal ${res.status}: ${url}`); return ''; }
    return res.text();
  };
  const [ics1, ics2] = await Promise.all([
    fetchIcal(URLS.akita_ical1),
    fetchIcal(URLS.akita_ical2),
  ]);
  const events = parseAkita(ics1, ics2);
  // 取得元はそのイベントを載せていたカレンダーの公開ページ（読めたカレンダーだけ。2つ目は 2026-11 時点で非公開）
  const fromCal1 = new Set(parseAkita(ics1).map(e => e.id));
  markSourcePage(events.filter(e => fromCal1.has(e.id)), googleCalendarPageUrl(URLS.akita_ical1));
  if (ics2) markSourcePage(events.filter(e => !fromCal1.has(e.id)), googleCalendarPageUrl(URLS.akita_ical2));
  console.log(`[秋田] ${events.length} 件取得 (iCal)`);
  return events;
}

/**
 * 長野地本: Google カレンダー iCal フィードを直接 fetch して解析する。
 * Playwright 不要（Google カレンダー URL は Cloudflare 対象外）。
 */
async function fetchNagano() {
  console.log(`[長野] iCal フィード取得: ${URLS.nagano}`);
  const res = await fetchWithTimeout(URLS.nagano, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept':     'text/calendar, */*',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const icsText = await res.text();
  const events  = parseNagano(icsText);
  console.log(`[長野] ${events.length} 件取得 (iCal)`);
  // 取得元は長野地本の公開 Google カレンダーのページ
  return markSourcePage(events, googleCalendarPageUrl(URLS.nagano));
}

/**
 * WordPress 系地本: 一覧ページから投稿 URL を取得し、各投稿ページを順次フェッチして
 * parserFn でイベントを抽出する共通関数。
 *
 * @param {BrowserContext} ctx
 * @param {string}         pref     - ログ用ラベル
 * @param {string}         listUrl  - 一覧ページ URL
 * @param {Function}       urlsFn   - 一覧ページ HTML からポスト URL 配列を返す関数
 * @param {Function}       postFn   - 個別投稿 HTML から events 配列を返す関数(($, url, counter) => [])
 * @param {number}         maxPosts - 最大取得投稿数
 */
/**
 * 一覧ページの $ から投稿 URL と紐づくサムネイル画像を抽出してスタブを生成する。
 *
 * 近畿 WP 系地本（三重・滋賀・奈良・和歌山）では個別投稿ページが Cloudflare に
 * ブロックされる（一覧ページは取得可能）。一覧ページに掲載されたサムネイル画像を
 * _flyerUrl としてスタブ化し、enrichFromFlyer で OCR する。
 *
 * @param {import('cheerio').CheerioAPI} $ - 一覧ページの cheerio インスタンス
 * @param {string[]} postUrls - 投稿 URL 配列
 * @param {string} pref - 都道府県キー（例: 'nara'）
 * @param {string} prefLabel - ログ用ラベル（例: '奈良'）
 * @returns {Array<Object>} _flyerUrl 付きスタブ配列
 */
/**
 * 一覧ページの $ から投稿 URL と紐づくサムネイル画像を抽出してスタブを生成する。
 *
 * @param {import('cheerio').CheerioAPI} $ - 一覧ページの cheerio インスタンス
 * @param {string[]} postUrls - 投稿 URL 配列
 * @param {string} prefKey  - 都道府県英語キー（例: 'nara'）— pref フィールドに使用
 * @param {string} idPrefix - ID プレフィックス（例: 'na'）
 * @param {string} prefLabel - ログ用ラベル（例: '奈良'）
 * @returns {Array<Object>} _flyerUrl 付きスタブ配列
 */
function extractListPageStubs($, postUrls, prefKey, idPrefix, prefLabel) {
  const postUrlSet = new Set(postUrls);
  const stubs      = [];
  let counter      = 0;

  // 各投稿リンクを基点に、最も近い article/li/div コンテナを探して画像を取得する
  $('a[href]').each((_, link) => {
    const url = ($(link).attr('href') || '').trim().replace(/\/$/, '') + '/';
    const normalUrl = ($(link).attr('href') || '').trim();
    // 投稿URLは absPcoUrl で完全なURLにそろえてある。一覧の「/pco/…」（ドメイン無し）のリンクも同じ形にして照合する
    const absUrl = absPcoUrl(normalUrl);
    const matchUrl = postUrlSet.has(url) ? url
      : postUrlSet.has(normalUrl) ? normalUrl
      : (absUrl && postUrlSet.has(absUrl)) ? absUrl
      : null;
    if (!matchUrl || stubs.some(s => s.url === matchUrl)) return;

    // コンテナ: article → li → .post/.entry → 親3段目まで試みる
    const $container = $(link).closest('article, li, .post, .entry, .hentry, [class*="post-"], [class*="entry-"]');
    const $scope     = $container.length ? $container : $(link).parent().parent().parent();

    // タイトル
    const rawTitle = ($scope.find('.entry-title, h2, h3, h4, h1').first().text()
                   || $(link).text() || '').trim().replace(/[「」]|掲載しました。?/g, '').trim();

    // サムネイル画像（wp-content/uploads に限定）
    // 除外: ロゴ・アイコン・矢印・nophoto など汎用画像
    //       ファイル名が MD5 ハッシュのみ（WordPress プレースホルダー）も除外
    const isPlaceholder = (s) =>
      /logo|icon|arrow|nophoto|noimage|dummy|placeholder/i.test(s)
      || /\/[0-9a-f]{32}\.(jpe?g|png)$/i.test(s);   // WP MD5ハッシュプレースホルダー

    let flyerUrl = '';
    $scope.find('img').each((_, img) => {
      for (const attr of ['src', 'data-src', 'data-lazy-src']) {
        const s = ($(img).attr(attr) || '').trim();
        if (s && /wp-content|\/uploads\//i.test(s)
              && /\.(jpe?g|png)/i.test(s)
              && !isPlaceholder(s)) {
          flyerUrl = s.startsWith('http') ? s : `https://www.mod.go.jp${s.startsWith('/') ? '' : '/'}${s}`;
          return false;
        }
      }
      // srcset の最初の画像も試みる
      const srcset = ($(img).attr('srcset') || '').split(',')[0].trim().split(' ')[0];
      if (srcset && /wp-content|\/uploads\//i.test(srcset) && /\.(jpe?g|png)/i.test(srcset)
          && !isPlaceholder(srcset)) {
        flyerUrl = srcset.startsWith('http') ? srcset : `https://www.mod.go.jp${srcset}`;
        return false;
      }
    });

    // 画像がない場合はPDFリンクも試みる（三重・和歌山など画像なしWP地本向け）
    if (!flyerUrl) {
      $scope.find('a[href]').each((_, a) => {
        const h = ($(a).attr('href') || '').trim();
        // 相対URL（/pco/...）も絶対URL（https://www.mod.go.jp/...）も受け入れる
        if (/\.pdf(\?.*)?$/i.test(h) && (h.startsWith('/') || /mod\.go\.jp/i.test(h))) {
          flyerUrl = h.startsWith('http') ? h : `https://www.mod.go.jp${h.startsWith('/') ? '' : '/'}${h}`;
          return false;
        }
      });
    }

    if (flyerUrl) {
      // 画像/PDFあり → OCR スタブ（日付は後でOCRで補完）
      stubs.push({
        id:             `${idPrefix}-flyer-${++counter}`,
        pref:           prefKey,
        date:           '', weekday: '',
        title:          (rawTitle || matchUrl.split('/').filter(Boolean).pop() || 'event').substring(0, 60),
        place:          '', address: '', time: '',
        category:       '', tag:      '',
        url:            matchUrl,
        notes:          null, ageRequirement: null, deadline: null, imageUrl: '',
        _flyerUrl:      flyerUrl,
      });
      return;
    }

    // 画像・PDFなし → コンテナのテキストから直接日付を抽出（三重・滋賀・和歌山 CF対策）
    const containerText = toHalfWidth($scope.text().replace(/\s+/g, ' ').trim());
    // 表記ゆれ吸収は lib/ocrDate.js に集約（曜日カッコ無し・年なしにも対応）
    const parsedTextDate = parseOcrDate(containerText);
    let textDate    = parsedTextDate ? parsedTextDate.dateStr : '';
    let textWeekday = parsedTextDate ? parsedTextDate.weekday : '';

    if (!rawTitle) return;  // タイトルなし → スキップ

    // タイトルテキストから "6/14" "7/11" などの月/日形式の日付も抽出を試みる
    if (!textDate) {
      const titleWithContainer = toHalfWidth((rawTitle + ' ' + containerText).substring(0, 200));
      // "6/14" or "6月14日" in title/anchor text
      const slashM = titleWithContainer.match(/(\d{1,2})\/(\d{1,2})(?!\d)/);
      if (slashM) {
        const now = new Date();
        const m = parseInt(slashM[1], 10), d = parseInt(slashM[2], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          textDate = `${now.getFullYear()}-${padTwo(m)}-${padTwo(d)}`;
        }
      }
    }

    if (!textDate) {
      // 日付が取れない → リンクスタブ（タイトル + 公式 URL のみ、日程未定）
      // CF ブロックで個別投稿を取得できない場合の最終フォールバック
      const cleanTitle = rawTitle
        .replace(/\d{4}\.\d{2}\.\d{2}/g, '')                               // YYYY.MM.DD 形式の日付
        .replace(/令和\d+年\d+月\d+日[（(][月火水木金土日祝]+[）)]/g, '')   // 令和年号の日付
        .replace(/\d{4}年\d+月\d+日[（(][月火水木金土日祝]+[）)]/g, '')     // 西暦の日付
        .replace(/\d+月\d+日[（(][月火水木金土日祝]+[）)]/g, '')             // 月日のみの日付
        .replace(/^\s*NEW\s*|\s*NEW\s*$/gi, '')                             // NEW ラベル
        .replace(/^\s*イベント情報\s*|\s*イベント情報\s*$/g, '')             // カテゴリ接頭辞
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleanTitle) return;  // クリーン後に空になったらスキップ

      stubs.push({
        id:             `${idPrefix}-link-${++counter}`,
        pref:           prefKey,
        date:           '', weekday: '',
        title:          cleanTitle.substring(0, 60),
        place:          '', address: '', time: '',
        category:       guessCategory(toHalfWidth(cleanTitle)),
        tag:            guessTag(cleanTitle),
        url:            matchUrl,
        notes:          '日時・場所等の詳細は公式サイトをご確認ください',
        ageRequirement: null, deadline: null, imageUrl: '',
      });
      return;
    }

    if (isPast(textDate)) return;  // 過去イベント → スキップ

    // 場所・時間も抽出
    const placeM = containerText.match(/(?:場所|会場|開催場所)[：: ]\s*(.{2,50}?)(?:\s+(?:日時|内容|[●■])|$)/);
    const place  = placeM ? placeM[1].trim().substring(0, 60) : '';
    const timeM  = containerText.match(/(\d+:\d+[～〜]\d+:\d+)/);
    const time   = timeM ? timeM[1] : '';

    stubs.push({
      id:             `${idPrefix}-${textDate.replace(/-/g, '')}-${++counter}`,
      pref:           prefKey,
      date:           textDate,
      weekday:        textWeekday,
      title:          rawTitle.substring(0, 60),
      place,
      address:        '',
      time,
      category:       guessCategory(toHalfWidth(rawTitle)),
      tag:            guessTag(rawTitle),
      url:            matchUrl,
      notes:          null, ageRequirement: null, deadline: null, imageUrl: '',
      // _flyerUrl なし → enrichFromFlyer はそのまま通過
    });
  });

  const imgStubs  = stubs.filter(s => s._flyerUrl);
  const textStubs = stubs.filter(s => !s._flyerUrl && s.date);
  const linkStubs = stubs.filter(s => !s._flyerUrl && !s.date);
  if (imgStubs.length > 0)  console.log(`[${prefLabel}] 一覧ページ画像スタブ: ${imgStubs.length} 件 (${imgStubs.map(s => s._flyerUrl.split('/').pop()).join(', ')})`);
  if (textStubs.length > 0) console.log(`[${prefLabel}] 一覧ページテキストスタブ: ${textStubs.length} 件 (${textStubs.map(s => `${s.date} ${s.title.substring(0,20)}`).join(', ')})`);
  if (linkStubs.length > 0) console.log(`[${prefLabel}] 一覧ページリンクスタブ: ${linkStubs.length} 件 (${linkStubs.map(s => s.title.substring(0, 20)).join(', ')})`);
  if (stubs.length === 0)   console.log(`[${prefLabel}] 一覧ページ画像スタブ: 0 件 ()`);
  return stubs;
}

/**
 * @param {string} pref      - ログ用ラベル（例: '奈良'）
 * @param {string} prefKey   - 都道府県英語キー（例: 'nara'）
 * @param {string} idPrefix  - ID プレフィックス（例: 'na'）
 */
async function fetchWpPosts(ctx, pref, prefKey, idPrefix, listUrl, urlsFn, postFn, maxPosts = 5) {
  console.log(`[${pref}] 一覧ページ取得: ${listUrl}`);
  let postUrls = [];
  let listStubs = [];
  let listHtml = '';

  // ── 一覧ページ（CF クリアランス用: ページを開いたまま保持する）──
  const listPage = await ctx.newPage();
  try {
    await listPage.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try {
      await listPage.waitForFunction(
        () => { const t = document.title; return t.length > 0 && !t.includes('Just a moment') && !t.includes('しばらくお待ちください'); },
        { timeout: 60_000 }
      );
    } catch {}
    await listPage.waitForTimeout(2000);
    listHtml   = await listPage.content();
    const $    = cheerio.load(listHtml, { decodeEntities: false });
    postUrls   = [...new Set(urlsFn($))].slice(0, maxPosts);
    console.log(`[${pref}] 投稿 URL ${postUrls.length} 件取得`);

    // 一覧ページからサムネイルスタブも取得（個別投稿が CF ブロックされる場合のフォールバック）
    if (postUrls.length > 0) {
      listStubs = extractListPageStubs($, postUrls, prefKey, idPrefix, pref);
    }
  } catch (err) {
    console.warn(`[${pref}] 一覧ページ失敗: ${err.message.substring(0, 60)}`);
    await listPage.close();
    return [];
  }

  if (postUrls.length === 0) {
    await listPage.close();
    return [];
  }

  // ── 各投稿ページ ──
  // 一覧スタブがある URL のセット（goto 成功時にスタブより HTML を優先するため参照する）
  const listStubUrlSet = new Set(listStubs.map(s => s.url));

  const events = [];
  const succeededUrls = new Set();
  let counter  = 0;

  // 個別投稿を取得する（2段階戦略）:
  // 1st: listPage で同一タブ遷移（CF クリアランス再利用）
  // 2nd: 新規ページで取得（1st が失敗した場合のフォールバック）
  for (const postUrl of postUrls) {
    const slug = postUrl.replace(/\/$/, '').split('/').pop();
    const hasStub = listStubUrlSet.has(postUrl);
    let html = null;

    // 1st: listPage の同一タブで遷移（?_=timestamp でCFパターンマッチ回避）
    const fetchUrl = postUrl + (postUrl.includes('?') ? '&' : '?') + '_=' + Date.now();
    try {
      const res = await listPage.goto(fetchUrl, { waitUntil: 'commit', timeout: 10_000, referer: listUrl });
      if (res) html = await res.text();
    } catch (err) {
      console.warn(`[${pref}] ${slug} 取得失敗(tab1): ${err.message.substring(0, 40)}`);
    }

    // 2nd: 新規ページで取得（listPage が CF に再ブロックされた場合のフォールバック）
    if (!html || html.length < 500) {
      const freshPage = await ctx.newPage();
      try {
        await freshPage.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 15_000, referer: listUrl });
        await freshPage.waitForTimeout(1500);
        html = await freshPage.content();
      } catch (err) {
        // サイレントに失敗（スタブが代替）
      } finally {
        await freshPage.close();
      }
    }

    if (!html) { await sleep(500); continue; }

    // CF チャレンジ判定ヘルパー
    const checkCf = ($inner) => {
      const bt = $inner('body').text().replace(/\s+/g, ' ').trim();
      return bt.length < 100 || /Just a moment|Enable JavaScript and cookies|しばらくお待ちください/i.test(bt);
    };

    try {
      let $ = cheerio.load(html, { decodeEntities: false });

      // 1stパスでCFブロックを検出 → 新規ページで再試行
      if (checkCf($)) {
        if (!hasStub) console.log(`[${pref}] ${slug} → CF検出、新規ページで再試行...`);
        const freshPage = await ctx.newPage();
        try {
          await freshPage.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 20_000, referer: listUrl });
          await freshPage.waitForTimeout(2000);
          const freshHtml = await freshPage.content();
          if (freshHtml && freshHtml.length > 500) {
            const $fresh = cheerio.load(freshHtml, { decodeEntities: false });
            if (!checkCf($fresh)) {
              $ = $fresh;
              html = freshHtml;
              console.log(`[${pref}] ${slug} → 新規ページで取得成功`);
            }
          }
        } catch { /* サイレントに失敗 */ } finally {
          await freshPage.close();
        }
      }

      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      if (bodyText.length < 100 || /Just a moment|Enable JavaScript|しばらくお待ちください/i.test(bodyText)) {
        if (!hasStub) console.log(`[${pref}] ${slug} → CF ブロック (bodyLen=${bodyText.length})`);
      } else {
        const evs = postFn($, postUrl, ++counter);
        if (evs.length) {
          console.log(`[${pref}] ${slug} → ${evs[0].date} ${evs[0].title.substring(0,30)}`);
          events.push(...evs);
          succeededUrls.add(postUrl);
        } else {
          if (!hasStub) console.log(`[${pref}] ${slug} → コンテンツ取得済み・0件 (bodyLen=${bodyText.length})`);
        }
      }
    } catch (err) {
      console.warn(`[${pref}] 投稿パース失敗: ${err.message.substring(0, 60)}`);
    }
    await sleep(500);
  }

  await listPage.close();

  // 一覧スタブをそのまま追加（in-page fetch で取得できなかった分をカバー）
  // - 画像/PDF スタブ: OCR に渡して日付・内容を補完
  // - リンクスタブ（date=""）: CF ブロックで個別投稿取得不能 → タイトル+URL のみ表示
  if (listStubs.length > 0) {
    const nonSucceeded = listStubs.filter(s => !succeededUrls.has(s.url));
    if (nonSucceeded.length > 0) {
      const ocrCount  = nonSucceeded.filter(s => s._flyerUrl).length;            // 画像/PDF → OCR
      const textCount = nonSucceeded.filter(s => !s._flyerUrl && s.date).length;  // テキスト日付あり
      const linkCount = nonSucceeded.filter(s => !s._flyerUrl && !s.date).length; // CF ブロック → リンクのみ
      if (ocrCount > 0)   console.log(`[${pref}] 一覧スタブ ${ocrCount} 件を追加 (OCR待ち)`);
      if (textCount > 0)  console.log(`[${pref}] 一覧スタブ ${textCount} 件を追加 (テキスト日付)`);
      if (linkCount > 0)  console.log(`[${pref}] 一覧スタブ ${linkCount} 件を追加 (日程未定リンク)`);
      events.push(...nonSucceeded);
    }
  }

  // フォールバック: 個別投稿・スタブからも取得できなかった場合、
  // 一覧ページ本文を直接 postFn でパース試みる（三重・滋賀など埋め込み型 WP 地本向け）
  if (events.length === 0 && listHtml) {
    try {
      const $list = cheerio.load(listHtml, { decodeEntities: false });
      const listEvs = postFn($list, listUrl, 0);
      if (listEvs.length > 0) {
        console.log(`[${pref}] 一覧ページ直接パース: ${listEvs.length} 件`);
        events.push(...listEvs);
      }
    } catch { /* 失敗しても無視 */ }
  }

  console.log(`[${pref}] ${events.length} 件取得`);
  return events;
}

//                                   label    prefKey      idPrefix  listUrl         urlsFn                postFn           maxPosts
const fetchMie      = (ctx) => fetchWpPosts(ctx, '三重',   'mie',      'mi',  URLS.mie,      parseMiePostUrls,      parseMiePost,      5);
const fetchShiga    = (ctx) => fetchWpPosts(ctx, '滋賀',   'shiga',    'sh',  URLS.shiga,    parseShigaPostUrls,    parseShigaPost,    5);
const fetchNara     = (ctx) => fetchWpPosts(ctx, '奈良',   'nara',     'na',  URLS.nara,     parseNaraPostUrls,     parseNaraPost,     5);
const fetchWakayama = (ctx) => fetchWpPosts(ctx, '和歌山', 'wakayama', 'wk',  URLS.wakayama, parseWakayamaPostUrls, parseWakayamaPost, 5);

/**
 * 兵庫の説明会まとめは GitHub Actions から 403/Cloudflare challenge になりやすい。
 * 相手サイトへの負荷とWAFへの不要な再試行を避けるため、通常定期実行では
 * 05:33 UTC? ではなく JST 05:33 開始の第1便（cron: 33 20 * * *）だけ更新確認する。
 * 手動実行・更新監視起動（SCRAPE_SCHEDULE が空）は必要時の実行なので確認する。
 */
function shouldRefreshHyogoDetailSources() {
  const schedule = String(process.env.SCRAPE_SCHEDULE || '').trim();
  if (!schedule) return true;
  return schedule === '33 20 * * *';
}

/**
 * mod.go.jp の静的HTML向け最小負荷取得。
 *
 * 兵庫での実測（GitHub Actions / 2026-10-04）:
 * - native fetch: 403
 * - 通常Playwright(JS有効): Cloudflare challenge
 * - JS無効 + main documentのみ: 200でHTML取得成功
 *
 * WAFを突破しようとせず「HTML documentを1回だけ」取得する。
 * 同じ静的HTML型の地本（札幌等）でも、通常ブラウザDOMが不安定な場合に使用する。
 * CSS/JS/画像/フォント/XHR/iframe等は一切要求しない。
 */
async function fetchStaticDocumentOnce(context, prefLabel, url) {
  console.log(`[${prefLabel}] document-only低負荷アクセス（1回のみ）: ${url}`);

  const browser = context.browser();
  if (!browser) throw new Error('Playwright browser を取得できません');

  const staticContext = await browser.newContext({
    javaScriptEnabled: false,
    locale: 'ja-JP',
    userAgent: USER_AGENT,
  });

  const page = await staticContext.newPage();
  let documentRequests = 0;
  try {
    await page.route('**/*', route => {
      const request = route.request();
      // メインHTMLのナビゲーション1回だけ許可する。
      // iframeを含むその他documentと、全サブリソースは遮断する。
      if (
        request.resourceType() === 'document'
        && request.isNavigationRequest()
        && request.frame() === page.mainFrame()
      ) {
        documentRequests++;
        return route.continue();
      }
      return route.abort();
    });

    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });

    const status = response?.status() || 0;
    const html = await page.content();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '(no title)';
    console.log(`[${prefLabel}] status=${status} documentRequests=${documentRequests} title=${title.trim().substring(0, 70)}`);

    if (status === 403 || status === 429 || isChallengeTitle(title)) {
      throw new Error(`アクセス制御 ${status || ''} ${title.trim()}`.trim());
    }
    if (status >= 400) throw new Error(`HTTP ${status}`);
    if (documentRequests !== 1) {
      throw new Error(`想定外のdocument要求数: ${documentRequests}`);
    }

    return cheerio.load(html, { decodeEntities: false });
  } finally {
    await staticContext.close().catch(() => {});
  }
}

/**
 * 説明会ページ専用の低負荷取得。
 * - JS無効
 * - メインHTML document 1回だけ
 * - native fetchへの即時リトライなし
 * - 403/429/Cloudflare challenge は尊重して即失敗
 */
async function fetchHyogoHtmlOnce(context, prefLabel, url, parserFn) {
  const $ = await fetchStaticDocumentOnce(context, prefLabel, url);
  const events = parserFn($);
  console.log(`[${prefLabel}] ${events.length} 件取得 (document-only)`);
  assertParseHealthy(prefLabel, $, events);
  return events;
}

/**
 * 説明会ページが403のときに、前回の同ページ由来イベントだけを維持する。
 * HTTP 403を「0件」と解釈して説明会を消さないためのキャッシュフォールバック。
 */
function loadPreviousHyogoBriefings() {
  try {
    const prev = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
    const base = normalizeUrl(URLS.hyogoSetsumeikai);
    const events = (prev.hyogo || []).filter(ev => {
      if (!ev?.date || isPast(ev.date) || !ev.url) return false;
      const url = normalizeUrl(String(ev.url).split('#')[0]);
      return !!base && url === base;
    });
    if (events.length) {
      console.log(`[兵庫(説明会)] 前回取得済み ${events.length} 件を維持（403時の再アクセスなし）`);
    }
    return events;
  } catch {
    return [];
  }
}

/**
 * 兵庫地本（2026-10-01 リニューアル後）:
 * 1) イベント詳細ページ / 説明会まとめページのHTMLを直接解析
 * 2) 各イベントボックス内の画像/PDFだけOCRし、HTMLで不足する項目を補完
 * 3) HTML構造が再変更され「将来日付があるのに0件」になった場合は
 *    fetchHtmlPref の健全性判定で失敗扱いにし、前回データを保護する
 *
 * TOP画像だけに依存しない。HTMLを一次情報、OCRを補助情報として扱う。
 */
async function fetchHyogo(context) {
  console.log('[兵庫] 新HP: イベント/説明会のHTMLボックスを直接解析します');

  // 新HPのイベントページと説明会ページは Cloudflare の判定が独立して揺れることがある。
  // 片方が一時的に403でも、もう片方の正常取得結果は捨てない。
  // 説明会は後段の兵庫県内募集窓口巡回でも重複取得できるため、
  // 「1サブページ失敗 = 兵庫全体失敗」とせず部分成功として継続する。
  // ただし両方とも失敗した場合だけ地本取得失敗として前回値保護に乗せる。
  let eventEvents = [];
  let briefingEvents = [];
  const sourceErrors = [];

  try {
    eventEvents = await fetchHtmlPref(
      context, '兵庫(イベント)', URLS.hyogoEvent, parseHyogoEvents,
    );
    // 専用パーサーで正常に読み直したので、同URL由来の旧 office_html は
    // 後段の「未再取得ソース保護」で持ち越さない。
    markRevisited(URLS.hyogoEvent);
  } catch (err) {
    sourceErrors.push(`イベント: ${err.message}`);
    console.warn(`[兵庫] イベントページ取得失敗（他経路を継続）: ${err.message}`);
  }

  // 同一ホストへの連続アクセスを避ける。説明会ページは特にWAF判定が厳しいため20秒以上空ける。
  await sleep(Math.max(BETWEEN_PAGES_MS, 20_000));

  if (shouldRefreshHyogoDetailSources()) {
    try {
      briefingEvents = await fetchHyogoHtmlOnce(
        context, '兵庫(説明会)', URLS.hyogoSetsumeikai, parseHyogoSetsumeikai,
      );
      // 説明会まとめを正常取得できた回は、このURL由来の旧 office_html を
      // 前回値として再混入させず、専用HTMLパーサーの結果を正とする。
      markRevisited(URLS.hyogoSetsumeikai);
    } catch (err) {
      sourceErrors.push(`説明会: ${err.message}`);
      console.warn(`[兵庫] 説明会ページ取得失敗: ${err.message} → 同一runでは再試行しません`);
      briefingEvents = loadPreviousHyogoBriefings();
    }
  } else {
    console.log('[兵庫(説明会)] 定期第2・第3便は再アクセスせず前回値を利用します');
    briefingEvents = loadPreviousHyogoBriefings();
  }

  if (eventEvents.length === 0 && briefingEvents.length === 0 && sourceErrors.length >= 2) {
    throw new Error(`兵庫の主要HTML情報源を取得できませんでした: ${sourceErrors.join(' / ')}`);
  }

  const htmlEvents = [...eventEvents, ...briefingEvents];
  console.log(`[兵庫] HTML直接取得: ${htmlEvents.length} 件（イベント ${eventEvents.length} / 説明会 ${briefingEvents.length} / 取得失敗 ${sourceErrors.length}）`);

  // 各ボックスに実際に含まれる画像/PDFだけをOCR対象にする。
  // 同じチラシが複数開催日のカードに紐づく場合はURL単位で1回だけ処理する。
  const assets = new Map();
  for (const ev of htmlEvents) {
    for (const assetUrl of ev._hyogoAssets || []) {
      if (!assets.has(assetUrl)) {
        assets.set(assetUrl, {
          sourceUrl: ev.url || URLS.hyogo,
          fallbackTitle: ev.title,
          fallbackCategory: ev.category,
        });
      }
    }
  }

  const ocrEvents = [];
  if (assets.size > 0 && await hasAnyOcrEngine()) {
    console.log(`[兵庫] イベントボックス内の画像/PDF ${assets.size} 件をOCR確認します`);
    for (const [assetUrl, meta] of assets) {
      console.log(`[兵庫 チラシOCR] ${assetUrl}`);
      const ocr = await ocrFlyerFull(assetUrl);
      await sleep(2000);
      if (!ocr) continue;

      for (const item of expandOcrResult(ocr)) {
        const parsed = parseOcrDate(safeStr(item.date));
        if (!parsed?.dateStr || isPast(parsed.dateStr)) continue;

        const title = fixOcrTitle(safeStr(item.title)) || meta.fallbackTitle;
        if (!title) continue;

        ocrEvents.push({
          id:             `hy-${parsed.dateStr.replace(/-/g, '')}-${titleHash(parsed.dateStr, title)}`,
          pref:           'hyogo',
          date:           parsed.dateStr,
          weekday:        parsed.weekday || '',
          title,
          place:          safeStr(item.place),
          address:        '',
          time:           safeStr(item.time),
          category:       meta.fallbackCategory || guessCategory(toHalfWidth(title)),
          tag:            guessTag(title),
          url:            meta.sourceUrl,
          notes:          safeStr(item.notes) || null,
          ageRequirement: safeStr(item.ageRequirement) || null,
          deadline:       safeStr(item.deadline) || null,
          imageUrl:       '',
          source_type:    'hyogo_box_ocr',
          _assetUrl:      assetUrl,
        });
      }
    }
  } else if (assets.size > 0) {
    console.log('[兵庫] OCRエンジンが利用できないため、HTML取得結果のみ使用します');
  }

  // OCRはHTMLの代替ではなく補完。同日同一イベントなら空欄だけ埋め、
  // HTMLに存在しないチラシイベントだけ追加する。
  // 同じ開催日で、そのイベント枠に貼られていたチラシの OCR は同じイベントとして扱う（scraper/lib/hyogoMerge.js）
  const merged = mergeHyogoOcr(htmlEvents, ocrEvents, isLikelySameEvent);

  const unique = dedupEvents(merged).sort((a, b) =>
    (a.date || '').localeCompare(b.date || '') || (a.title || '').localeCompare(b.title || '', 'ja')
  );
  console.log(`[兵庫] 合計 ${unique.length} 件取得（HTML優先 + OCR補完）`);
  return unique;
}

/**
 * 栃木地本ページを取得し、JPG ポスターを OCR してイベント一覧を返す。
 * 利用可能なOCRエンジンがない場合は空配列を返す（OCR スキップ）。
 */
async function fetchTochigi(context) {
  console.log(`[栃木] アクセス: ${URLS.tochigi}`);

  const page = await context.newPage();
  let imageUrls = [];
  try {
    await page.goto(URLS.tochigi, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try {
      await page.waitForFunction(
        () => {
          const t = document.title;
          return t.length > 0
            && !t.includes('Just a moment')
            && !t.includes('Attention Required')
            && !t.includes('しばらくお待ちください');
        },
        { timeout: 90_000 }
      );
    } catch { /* チャレンジなし or タイムアウト */ }
    await page.waitForTimeout(2000);
    const html  = await page.content();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
    console.log(`[栃木] page title: ${title.trim().substring(0, 70)}`);
    if (isChallengeTitle(title)) throw new Error(`Cloudflare challenge: ${title.trim()}`);
    const $    = cheerio.load(html, { decodeEntities: false });
    imageUrls  = parseTochigiImages($);
    console.log(`[栃木] ${imageUrls.length} 件の画像を検出`);
  } catch (err) {
    console.warn(`[栃木] Playwright 失敗: ${err.message}`);
  } finally {
    await page.close();
  }

  if (!await hasAnyOcrEngine()) {
    console.log('[栃木] 利用可能なOCRエンジンがないため OCR スキップ');
    return [];
  }
  if (imageUrls.length === 0) return [];

  const events = [];
  let idx = 0;
  for (const imgUrl of imageUrls) {
    console.log(`[栃木 OCR] ${imgUrl}`);
    const ocr = await ocrImageFull(imgUrl);
    // 2秒待機（Groq: 30RPM、キャッシュヒット時はほぼ即時）
    await sleep(2000);
    if (!ocr) continue;

    for (const item of expandOcrResult(ocr)) {
      const rawDate = toHalfWidth((item.date || '').replace(/\s+/g, ' ').trim());
      const dtMatch = rawDate.match(/令和(\d+)年(\d+)月(\d+)日[（(]([月火水木金土日祝・]+)[）)]/);
      if (!dtMatch) { console.warn(`[栃木 OCR] 日付パース失敗: "${item.date}"`); continue; }

      const year    = reiwaToAD(parseInt(dtMatch[1], 10));
      const month   = parseInt(dtMatch[2], 10);
      const day     = parseInt(dtMatch[3], 10);
      const weekday = dtMatch[4];
      const dateStr = `${year}-${padTwo(month)}-${padTwo(day)}`;
      if (isPast(dateStr)) continue;

      const title = item.title ? fixOcrTitle(item.title.trim()) : '';
      if (!title) continue;

      events.push({
        id:             `tc-${dateStr.replace(/-/g, '')}-${titleHash(dateStr, title)}`,
        pref:           'tochigi',
        date:           dateStr,
        weekday,
        title,
        place:          (item.place          || '').trim(),
        address:        '',
        time:           (item.time           || '').trim(),
        category:       guessCategory(toHalfWidth(title)),
        tag:            guessTag(title),
        url:            '',
        notes:          item.notes          || null,
        ageRequirement: item.ageRequirement || null,
        deadline:       item.deadline       || null,
        imageUrl:       '',  // OCR 済みのため再処理不要
      });
    }
  }

  console.log(`[栃木] ${events.length} 件取得 (OCR)`);
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 富山地本ページを取得し、JPG ポスターを OCR してイベント一覧を返す。
 * 利用可能なOCRエンジンがない場合は空配列を返す（OCR スキップ）。
 */
async function fetchToyama(context) {
  console.log(`[富山] アクセス: ${URLS.toyama}`);

  const page = await context.newPage();
  let imageUrls = [];
  try {
    await page.goto(URLS.toyama, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    try {
      await page.waitForFunction(
        () => {
          const t = document.title;
          return t.length > 0
            && !t.includes('Just a moment')
            && !t.includes('Attention Required')
            && !t.includes('しばらくお待ちください');
        },
        { timeout: 90_000 }
      );
    } catch { /* チャレンジなし or タイムアウト */ }
    await page.waitForTimeout(2000);
    const html  = await page.content();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
    console.log(`[富山] page title: ${title.trim().substring(0, 70)}`);
    if (isChallengeTitle(title)) throw new Error(`Cloudflare challenge: ${title.trim()}`);
    const $   = cheerio.load(html, { decodeEntities: false });
    imageUrls = parseToyamaImages($);
    console.log(`[富山] ${imageUrls.length} 件の画像を検出`);
  } catch (err) {
    console.warn(`[富山] Playwright 失敗: ${err.message}`);
  } finally {
    await page.close();
  }

  if (!await hasAnyOcrEngine()) {
    console.log('[富山] 利用可能なOCRエンジンがないため OCR スキップ');
    return [];
  }
  if (imageUrls.length === 0) return [];

  const events = [];
  let idx = 0;
  for (const imgUrl of imageUrls) {
    console.log(`[富山 OCR] ${imgUrl}`);
    const ocr = await ocrImageFull(imgUrl);
    // 2秒待機（Groq: 30RPM、キャッシュヒット時はほぼ即時）
    await sleep(2000);
    if (!ocr) continue;

    for (const item of expandOcrResult(ocr)) {
      const rawDate = toHalfWidth((item.date || '').replace(/\s+/g, ' ').trim());
      const dtMatch = rawDate.match(/令和(\d+)年(\d+)月(\d+)日[（(]([月火水木金土日祝・]+)[）)]/);
      if (!dtMatch) { console.warn(`[富山 OCR] 日付パース失敗: "${item.date}"`); continue; }

      const year    = reiwaToAD(parseInt(dtMatch[1], 10));
      const dateStr = `${year}-${padTwo(parseInt(dtMatch[2], 10))}-${padTwo(parseInt(dtMatch[3], 10))}`;
      if (isPast(dateStr)) continue;

      const title = item.title ? fixOcrTitle(item.title.trim()) : '';
      if (!title) continue;

      events.push({
        id:             `to-${dateStr.replace(/-/g, '')}-${titleHash(dateStr, title)}`,
        pref:           'toyama',
        date:           dateStr,
        weekday:        dtMatch[4],
        title,
        place:          (item.place          || '').trim(),
        address:        '',
        time:           (item.time           || '').trim(),
        category:       guessCategory(toHalfWidth(title)),
        tag:            guessTag(title),
        url:            '',
        notes:          item.notes          || null,
        ageRequirement: item.ageRequirement || null,
        deadline:       item.deadline       || null,
        imageUrl:       '',
      });
    }
  }

  console.log(`[富山] ${events.length} 件取得 (OCR)`);
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

// ── 募集案内所ページ から PDF/画像を収集してイベントを抽出 ─────────

/**
 * Playwright ステルスコンテキストでページを取得して Cheerio オブジェクトを返す。
 * mod.go.jp は Cloudflare 保護のため素の fetch() では 403 になるため必須。
 * @param {import('playwright').BrowserContext} ctx
 * @param {string} url
 */
const officePageResponses = new Map();
const officeAssetResults = new Map();
const officeCrawlReport = { checkedAt: null, runId: process.env.GITHUB_RUN_ID || null, pages: [] };

/** fetchPagePlaywright で取得したページの実際の URL（転送用ページなら転送先）。未取得なら渡した URL */
function pageFinalUrl(url) {
  return officePageResponses.get(normalizeUrl(url))?.finalUrl || url;
}

async function fetchPagePlaywright(ctx, url) {
  const normalized = normalizeUrl(url);
  const cached = officePageResponses.get(normalized);
  if (cached) return cached.html ? cheerio.load(cached.html) : null;
  let page = null;
  try {
    page = await ctx.newPage();
    await page.route('**/*', route => {
      const request = route.request();
      if (['image', 'media', 'font', 'stylesheet'].includes(request.resourceType())
          || (request.isNavigationRequest() && request.frame() !== page.mainFrame())) return route.abort();
      return route.continue();
    });
    const { html, status, finalUrl } = await readOfficeSnapshot(page, url);
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
    if (status < 200 || status >= 400 || isChallengeTitle(title)) {
      officePageResponses.set(normalized, { status, finalUrl, error: `HTTP ${status}: ${title.slice(0, 80)}` });
      console.warn(`[OfficeHTML] 取得失敗 ${status}: ${url}`);
      return null;
    }
    officePageResponses.set(normalized, { html, status, finalUrl });
    return cheerio.load(html);
  } catch (err) {
    officePageResponses.set(normalized, { error: err.message });
    console.warn(`  [fetch] エラー: ${url} → ${err.message}`);
    return null;
  } finally {
    if (page) await page.close().catch(() => {});
  }
}

/**
 * OCR結果またはアセット情報から日付文字列・曜日を解析する。
 * @returns {{ dateStr: string, weekday: string }|null}
 */
function parseOcrDate(ocrDate) {
  if (!ocrDate) return null;
  // 表記ゆれの吸収は lib/ocrDate.js に集約している（parseTextToEvent と同じ規則）。
  // 以前はここも曜日カッコ必須で、「2026年8月22日」「8/22（土）」等を取りこぼしていた。
  return parseDateFromText(ocrDate);
}

// ── 関東 各募集案内所の個別ページ（先回り巡回用URL一覧）────────────
// 中央ページが事務所イベントを集約しているが、事務所が独自ページにのみ
// イベント（主にチラシ PDF/画像）を掲載する可能性に備え、毎回巡回する。
// 日付入りチラシ／イベント系チラシが無ければ即スキップ（高速）。
const KANTO_OFFICE_URLS = {
  ibaraki: [
    'https://www.mod.go.jp/pco/ibaraki/jimusho/hitachi.html',
    'https://www.mod.go.jp/pco/ibaraki/jimusho/mito.html',
    'https://www.mod.go.jp/pco/ibaraki/jimusho/tsuchiura.html',
    'https://www.mod.go.jp/pco/ibaraki/jimusho/ryugasaki.html',
    'https://www.mod.go.jp/pco/ibaraki/jimusho/chikusei.html',
  ],
  gunma: [
    'https://www.mod.go.jp/pco/gunma/bosyuannai/maebashi_sho/maebashi.html',
    'https://www.mod.go.jp/pco/gunma/bosyuannai/oota_sho/oota.html',
    'https://www.mod.go.jp/pco/gunma/bosyuannai/takasaki_sho/takasaki.html',
    'https://www.mod.go.jp/pco/gunma/bosyuannai/numata_sho/numata.html',
  ],
  tochigi: [
    'https://www.mod.go.jp/pco/tochigi/contact.html',
    'https://www.mod.go.jp/pco/tochigi/recruit.html',
    'https://www.mod.go.jp/pco/tochigi/event.html',
  ],
  chiba: [
    'https://www.mod.go.jp/pco/chiba/map/itikawatop.html',
    'https://www.mod.go.jp/pco/chiba/map/funabashitop.html',
    'https://www.mod.go.jp/pco/chiba/map/narita.html',
    'https://www.mod.go.jp/pco/chiba/map/mobara.html',
    'https://www.mod.go.jp/pco/chiba/map/kisaradu.html',
  ],
  saitama: [
    'https://www.mod.go.jp/pco/saitama/office/asaka-office.html',
    'https://www.mod.go.jp/pco/saitama/office/saitama-office.html',
    'https://www.mod.go.jp/pco/saitama/office/iruma-office.html',
    'https://www.mod.go.jp/pco/saitama/office/kumagaya-office.html',
    'https://www.mod.go.jp/pco/saitama/office/chichibu-office.html',
  ],
  // 東京の旧 /pco/tokyo/<office>/event.html は廃止(404)。イベントは fetchTokyo が
  // event2/calendar.js から取得するため、ここでの巡回対象からは除外する。
  kanagawa: [
    'yokosuka', 'atugi', 'kamiooka', 'kawasaki', 'ichigao', 'mizo',
    'fujisawa', 'chuou', 'yokohama', 'hiratuka', 'sagami', 'odawara',
  ].map(s => `https://www.mod.go.jp/pco/kanagawa/mado/${s}/${s}.html`),
};

const KANTO_PREFS = new Set(Object.keys(KANTO_OFFICE_URLS));

const OFFICE_EVENT_KW = /イベント|説明会|相談会|見学|体験|公開|フェス|まつり|祭|広報|採用|募集|セミナー|ガイダンス|インターン|オープンキャンパス|フェア|ブース|出張|公務員|自衛官/;
const OFFICE_ASSET_URL_KW = /event|events|oshirase|news|topics|setsumei|session|recruit|saiyou|bosyu|kouho|chirashi|annai|fair|fes|taiken|kengaku|schedule|calendar/i;
const OFFICE_SKIP_TEXT_KW = /所在地|住所|電話|TEL|FAX|アクセス|地図|お問い合わせ|メール|受付時間|Copyright|プライバシー|サイトマップ|募集案内所の紹介|地域事務所の紹介|所長|事務所紹介/;
const OFFICE_SKIP_ASSET_KW = /logo|icon|banner|btn|common|arrow|header|footer|sns|line|instagram|facebook|youtube|map|access|profile|staff|photo|album|gallery|sitemap|(?:^|[\/_-])nav\d*(?:[_\.\/-]|$)|webmanual|riyoukiyaku/i;

function compactText(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function decodeForMatch(text) {
  try { return decodeURIComponent(text); } catch { return text || ''; }
}

function officeNamesLabel(names) {
  const uniq = [...new Set((names || []).filter(Boolean))];
  if (uniq.length <= 3) return uniq.join('・');
  return `${uniq.slice(0, 3).join('・')} ほか${uniq.length - 3}拠点`;
}

function loadRecruitmentOfficePages() {
  const officesData = JSON.parse(fs.readFileSync(OFFICES_PATH, 'utf8'));
  return buildOfficePages(officesData.offices, officeEventSources.offices, new Set(), KANTO_OFFICE_URLS);
}

function parseOfficeEventDate(text, context = null) {
  const t = toHalfWidth(compactText(text));
  const now = new Date(Date.now() + 9 * 3600 * 1000);

  const build = (year, month, day, weekday = '') => {
    const y = Number(year), m = Number(month), d = Number(day);
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    const dateStr = `${y}-${padTwo(m)}-${padTwo(d)}`;
    if (isPast(dateStr)) return null;
    return { dateStr, weekday: weekday || calcWeekday(dateStr) };
  };

  // 令和（「元年」含む）/ R表記。元 → 1。過去日付は build() の isPast で除外。
  let m = t.match(/(?:令和|R|Ｒ)\s*(元|\d{1,2})\s*年?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?(?:[（(]\s*([月火水木金土日祝])\s*[）)])?/i);
  if (m) return build(reiwaToAD(reiwaNum(m[1])), m[2], m[3], m[4]);

  // 平成（「元年」含む）。ほぼ確実に過去 → build() の isPast で除外される。
  m = t.match(/平成\s*(元|\d{1,2})\s*年?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?(?:[（(]\s*([月火水木金土日祝])\s*[）)])?/);
  if (m) return build(HEISEI_BASE + reiwaNum(m[1]), m[2], m[3], m[4]);

  m = t.match(/(20\d{2})\s*[年\/.-]\s*(\d{1,2})\s*(?:月|[\/.-])\s*(\d{1,2})\s*日?(?:[（(]\s*([月火水木金土日祝])\s*[）)])?/);
  if (m) return build(m[1], m[2], m[3], m[4]);

  // 年が無い「M月D日（曜）」: 曜日と整合する年を厳格に確定（合わなければ却下）。
  m = t.match(/(?:^|[^\d])(\d{1,2})\s*[月\/.]\s*(\d{1,2})\s*日?(?:[（(]\s*([月火水木金土日祝])\s*[）)])?/);
  if (m) {
    // HTML without a year must not roll an old entry into next year.
    let yr;
    if (context?.strict) {
      yr = context.year || now.getUTCFullYear();
      if (context.fiscal && Number(m[1]) <= 3) yr++;
      if (m[3] && m[3] !== '祝' && calcWeekday(`${yr}-${padTwo(Number(m[1]))}-${padTwo(Number(m[2]))}`) !== m[3]) return null;
    } else yr = resolveYearByWeekday(m[1], m[2], m[3], now.getUTCFullYear());
    if (yr == null) return null; // 曜日が直近の将来と不一致＝古いチラシ/誤読 → 確定しない
    return build(yr, m[1], m[2], m[3]);
  }

  return null;
}

// 募集案内所イベントの整形・非イベント判定は共通モジュール(shared/officeTitle.cjs)に一本化。
// 既存の呼び出し契約に合わせた薄いラッパー。
const isOfficeJunkText    = (text) => officeIsJunk(text);
const cleanOfficeEventTitle = (text) => cleanOfficeTitle(text) || '募集案内所イベント';

/**
 * 出力直前に全イベントのタイトルを最終整形する（収集後の整形チョークポイント）。
 * events.json に綺麗なタイトルを書き出すことで、アプリ表示だけでなく
 * プッシュ通知（events.json のタイトルを直接使用）も整形済みになる。
 */
function finalizeTitle(title, sourceType) {
  if (!title) return title;
  // 全イベント共通: 末尾の誘導文言（詳細はこちら 等）を除去
  let t = stripTrailingCta(compactText(title));
  // 募集案内所イベントは表ヘッダー・時間/場所・注記なども除去
  if (typeof sourceType === 'string' && sourceType.startsWith('office')) {
    t = cleanOfficeTitle(t);
  }
  t = t.replace(/\s+/g, ' ').replace(/^[\s／/:：、,．.\-–—~〜]+|[\s／/:：、,．.\-–—~〜]+$/g, '').trim();
  return t || title;
}

function officeNotes(meta, extra = null) {
  const label = officeNamesLabel(meta.officeNames);
  return [`掲載元: ${label || '募集案内所・地域事務所'}`, extra].filter(Boolean).join('\n') || null;
}

function makeOfficeEvent({ meta, parsed, title, place, url, notes, sourceType, time = '', ageRequirement = null, deadline = null }) {
  const prefCode = (meta.pref || 'xx').slice(0, 2);
  const safeTitle = fixOcrTitle(safeStr(title)) || '募集案内所イベント';
  return {
    id:             `${prefCode}-office-${parsed.dateStr.replace(/-/g, '')}-${titleHash(parsed.dateStr, `${url}|${safeTitle}|${meta.pref}`)}`,
    pref:           meta.pref,
    date:           parsed.dateStr,
    weekday:        parsed.weekday,
    title:          safeTitle,
    place:          safeStr(place) || (sourceType === 'office_html' ? '' : officeNamesLabel(meta.officeNames)),
    address:        '',
    time:           safeStr(time) || '',
    category:       guessCategory(toHalfWidth(safeTitle)),
    tag:            guessTag(safeTitle),
    url,
    notes:          officeNotes(meta, notes),
    ageRequirement,
    deadline,
    source_type:    sourceType,
    // 取得経路の印。ID は前回のものを引き継ぐことがある（shared/eventIdContinuity.cjs）ため、
    // 経路の判定に ID の接頭辞（-off-/-office-）を使わない
    source_path:    'office',
  };
}

// 表（table）を行・列単位で解析し、日付/名称/場所を列ごとに取得する。
// 「月日（曜日） イベント名 場 所 …」のように1行へ潰れる不具合を防ぎ、場所も拾える。
function extractOfficeTableEvents($, table, pageUrl, meta, seen, events, contextFor) {
  const rows = $(table).find('tr');
  if (rows.length < 2) return; // ヘッダ＋データが必要
  // ヘッダ行（見出し語を含む最初の行）と列見出しを推定
  let headerIdx = -1;
  let cols = [];
  rows.each((ri, tr) => {
    if (headerIdx >= 0) return;
    const cells = $(tr).find('th,td').map((_c, c) => compactText($(c).text())).get();
    const headers = cells.filter(c => c.length < 25).map(c => c.replace(/\s/g, ''));
    if (headers.some(c => /月日|日付|日時|開催日|期日|日程/.test(c)) && headers.some(c => /イベント|行事|名称|内容/.test(c))) {
      headerIdx = ri; cols = cells;
    }
  });
  if (headerIdx < 0) return false;
  // 見出しは「場 所」のように空白入りのことがあるため、空白を除去して照合する
  const colOf = (re, fb) => { const i = cols.findIndex(c => re.test(c.replace(/\s/g, ''))); return i >= 0 ? i : fb; };
  const dateCol  = colOf(/月日|日付|日時|開催日|期日|日程/, 0);
  const titleCol = colOf(/イベント|行事|名称|内容|催/, 1);
  const placeCol = colOf(/場所|会場|開催地/, -1);

  rows.each((ri, tr) => {
    if (ri <= headerIdx) return; // ヘッダ行以前はスキップ
    const cells = $(tr).find('td,th').map((_c, c) => compactText($(c).text())).get();
    if (cells.length < 2) return;
    const joined = cells.join(' ');
    if (!OFFICE_EVENT_KW.test(joined) || isOfficeJunkText(joined) || isActivityReport(joined)) return;
    const parsed = parseOfficeEventDate(cells[dateCol] || '', contextFor(tr));
    if (!parsed) return;
    if (weekdayConflict(joined, parsed.dateStr)) return; // 曜日が合わない＝年の取り違え
    const rawTitle = cells[titleCol] || cells.find((c, i) => i !== dateCol && c) || '';
    const title = cleanOfficeTitle(rawTitle) || cleanOfficeTitle(joined);
    if (!title || title === '募集案内所イベント' || title.replace(/[\s　]/g, '').length < 4) return;
    if (officeIsJunk(title)) return; // 整形後タイトルが非イベント（フォーム項目等）なら除外
    const place = placeCol >= 0 ? cleanOfficePlace(cells[placeCol] || '') : '';
    const key = `${parsed.dateStr}|${title.slice(0, 40)}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push(makeOfficeEvent({
      meta, parsed, title,
      place,
      url: pageUrl, notes: null, sourceType: 'office_html',
    }));
  });
  return true;
}

function extractOfficeHtmlEvents($, pageUrl, meta) {
  const events = [];
  const seen = new Set();
  const contextFor = createYearContext($);
  // 過去日付で0件となったデータ表も処理済みとし、表全体を別のイベントとして再解釈しない。
  const handledTables = new Set();
  $('table').each((_t, table) => {
    if (extractOfficeTableEvents($, table, pageUrl, meta, seen, events, contextFor)) handledTables.add(table);
  });
  // 2) 表の外＋レイアウト表の中の要素を従来どおり解析（データ表は上で処理済みなので除外）
  const selector = 'a[href], li, tr, article, section, div[class*="event"], div[class*="news"], div[class*="topic"], div[class*="post"]';
  $(selector).each((_i, el) => {
    const tbl = $(el).closest('table').get(0);
    if (tbl && handledTables.has(tbl)) return; // データ表として整形済み。レイアウト表は通す
    if ($(el).find('table').toArray().some(table => handledTables.has(table))) return;
    const text = compactText($(el).text());
    if (isActivityReport(text)) return;
    if (text.length < 8 || text.length > 220) return;
    if (!OFFICE_EVENT_KW.test(text)) return;
    if (OFFICE_SKIP_TEXT_KW.test(text)) return;
    // 過去報告・制度説明・お知らせ、メール/住所混入・常時開催の案内などはイベントではないので除外
    if (isOfficeJunkText(text)) return;
    // ナビメニュー/カテゴリ一覧の塊（「イベント情報」等の見出し語が複数回出る）は除外
    const navHits = (text.match(/イベント情報|採用試験情報|入札情報|重要なお知らせ|トピックス|お知らせ一覧|すべて/g) || []).length;
    if (navHits >= 2) return;
    const parsed = parseOfficeEventDate(text, contextFor(el));
    if (!parsed) return;
    // 見出しの直後の本文が活動報告（「…を実施しました」）なら過去の記事。
    // 本文の「M月D日（曜）」と決めた日付の曜日が食い違う場合も、年を取り違えた過去の記事として除外する
    if (isReportBlock($, el, text)) return;
    if (weekdayConflict(`${text} ${followingText($, el)}`, parsed.dateStr)) return;

    const href = $(el).attr('href') || $(el).find('a[href]').first().attr('href') || '';
    const norm = href ? normalizeUrl(href, pageUrl) : null;
    let url = pageUrl;
    if (norm) {
      try { url = new URL(href, pageUrl).href; } catch { url = norm; }
    }

    const title = cleanOfficeEventTitle(text);
    // 整形した結果ほとんど中身が残らない（救済不能な）ものはイベントにしない
    if (title === '募集案内所イベント' || title.replace(/[\s　]/g, '').length < 4) return;
    if (officeIsJunk(title)) return; // 整形後タイトルが非イベントなら除外
    const key = `${parsed.dateStr}|${title.slice(0, 40)}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push(makeOfficeEvent({
      meta,
      parsed,
      title,
      place: '',
      url,
      notes: null,
      sourceType: 'office_html',
    }));
  });
  return events.filter(e => e.title !== '募集案内所イベント' && !isJunkOrStubTitle(e.title));
}

function extractOfficeCandidateAssets($, pageUrl) {
  if (isExcludedSource({ url: pageUrl })) return [];
  const seen = new Set();
  const candidates = [];

  function add(rawUrl, text = '') {
    const norm = normalizeUrl(rawUrl, pageUrl);
    if (!norm || !isAssetUrl(norm) || seen.has(norm)) return;
    if (isExcludedSource({ url: norm, text })) return;
    const haystack = decodeForMatch(`${norm} ${text}`);
    if (OFFICE_SKIP_ASSET_KW.test(haystack)) return;
    const hasDate = !!parseOfficeEventDate(haystack);
    const eventish = OFFICE_EVENT_KW.test(haystack) || OFFICE_ASSET_URL_KW.test(haystack);
    if (!hasDate && !eventish) return;

    let abs;
    try { abs = new URL(rawUrl, pageUrl).href; } catch { abs = norm; }
    seen.add(norm);
    candidates.push({
      url: abs,
      normalized: norm,
      type: isPdfUrl(norm) ? 'pdf' : 'image',
      linkText: compactText(text).slice(0, 120),
      sourcePageUrl: pageUrl,
    });
  }

  $('a[href]').each((_i, el) => add($(el).attr('href') || '', $(el).text()));
  $('img[src]').each((_i, el) => {
    const text = [$(el).attr('alt'), $(el).closest('a').text()].filter(Boolean).join(' ');
    add($(el).attr('src') || '', text);
  });
  return candidates;
}

// ── このrunで実際に読み直した情報源（ページURL・チラシURL） ──────────────
// 前回の募集案内所イベントを「捨ててよい」のは、その情報源を今回きちんと読み直した場合だけ。
// 以前は「地本HQを探索したか」だけで判定していたため、HQ探索は済んだが全国巡回が時間切れで
// 届かなかった地本（2026-09-23 山梨・兵庫・岡山）の前回イベントが丸ごと消えた。
const revisitedSources = new Set();
function markRevisited(url) {
  const n = normalizeUrl(url);
  if (n) revisitedSources.add(n);
}
function wasRevisited(url) {
  const n = normalizeUrl(url);
  return !!n && revisitedSources.has(n);
}

async function ocrOfficeAssets(assets, meta, maxAssets = 2, outcomes = null, cutoffReached = () => false) {
  const events = [];
  const plan = planOfficeAssets(assets, maxAssets, process.env.GITHUB_RUN_NUMBER);
  for (const asset of plan.selected) {
    if (cutoffReached()) break;
    const normalized = normalizeUrl(asset.url);
    const reused = officeAssetResults.has(normalized);
    let ocr = reused ? officeAssetResults.get(normalized) : null;
    try { if (!reused) ocr = await ocrFlyerFull(asset.url); }
    catch (err) { console.warn(`[OfficeOCR] 資料取得・OCR失敗: ${asset.url} → ${err.message}`); }
    if (!reused) officeAssetResults.set(normalized, ocr);
    if (outcomes) outcomes.push({ url: asset.url, status: ocr ? 'read' : 'no_result', reused });
    if (!reused) await sleep(1500);
    if (ocr) markRevisited(asset.url); // 読めた＝今回の結果が正（読めなかったら前回を維持）
    const parsed = ocr ? parseOcrDate(ocr.date) : null;
    if (!parsed || isPast(parsed.dateStr)) continue;
    const title = (ocr.title && fixOcrTitle(safeStr(ocr.title))) || asset.linkText || asset.text || '募集案内所イベント';
    events.push(makeOfficeEvent({
      meta,
      parsed,
      title,
      place: safeStr(ocr.place) || officeNamesLabel(meta.officeNames),
      url: asset.url,
      notes: ocr.notes || null,
      sourceType: 'office_ocr',
      time: safeStr(ocr.time) || '',
      ageRequirement: safeStr(ocr.ageRequirement) || null,
      deadline: safeStr(ocr.deadline) || null,
    }));
  }
  if (outcomes) { outcomes.eligible = plan.eligible; outcomes.ignored = plan.ignored; }
  return events;
}

/**
 * offices.json の全国募集案内所・地域事務所URLをユニーク化して巡回する。
 * 関東は KANTO_OFFICE_URLS の個別URLが精密なためここでは除外する。
 * HTML本文で日付とイベント語が取れるものはOCRなしで追加し、
 * PDF/画像チラシ候補だけ既存OCRパイプラインへ流す。
 */
async function crawlNationwideOffices(withFreshContext, cutoff) {
  if (!withFreshContext) return [];
  let pages = loadRecruitmentOfficePages();
  const only = (process.env.OFFICE_CRAWL_PREFS || process.env.SCRAPE_ONLY_PREFS || '').split(',').map(v => v.trim()).filter(Boolean);
  if (only.length) pages = pages.filter(p => only.includes(p.pref));
  pages = orderOfficePages(pages, rotationOffset(pages.length, { runNumber: process.env.GITHUB_RUN_NUMBER }));
  const positiveInt = (value, fallback) => { const n = Number.parseInt(value, 10); return Number.isFinite(n) && n >= 0 ? n : fallback; };
  const maxPages = positiveInt(process.env.OFFICE_CRAWL_MAX_PAGES, pages.length);
  const maxAssets = positiveInt(process.env.OFFICE_CRAWL_MAX_ASSETS, 2);
  const ocrReady = await hasAnyOcrEngine();
  console.log(`[OfficeOCR] 全国・関東募集窓口 ${Math.min(maxPages, pages.length)}/${pages.length} URLをHTML巡回開始`);
  const result = await crawlOfficePages({
    pages: pages.slice(0, maxPages), ocrReady,
    cutoffReached: () => !!cutoff?.reached(), sleep,
    delayMs: positiveInt(process.env.OFFICE_CRAWL_DELAY_MS, 1800),
    maxSubPages: positiveInt(process.env.OFFICE_CRAWL_MAX_SUBPAGES, 2), maxAssets,
    skipReason: meta => meta.pref === 'hyogo' && !shouldRefreshHyogoDetailSources() ? 'hyogo_daily_limit' : '',
    markRevisited, log: console.log, onRows: rows => { officeCrawlReport.pages = rows; },
    fetchPage: async meta => {
      if (meta.pref === 'hyogo') {
        const document = await withFreshContext(ctx => fetchStaticDocumentOnce(ctx, `兵庫募集窓口:${officeNamesLabel(meta.officeNames)}`, meta.url));
        return { document, status: 200, finalUrl: meta.url };
      }
      const document = await withFreshContext(ctx => fetchPagePlaywright(ctx, meta.url));
      const response = officePageResponses.get(meta.normalized) || {};
      return { document, status: response.status, finalUrl: response.finalUrl, error: response.error };
    },
    extractHtml: extractOfficeHtmlEvents,
    collectAssets: ($, url) => {
      const pref = pages.find(p => p.normalized === normalizeUrl(url))?.pref;
      const assets = [...extractOfficeCandidateAssets($, url), ...findEventLinks($, url).assets,
        ...(KANTO_PREFS.has(pref) ? extractKantoOfficeCandidateAssets($, url) : [])];
      // Legacy date-based candidates take precedence over generic metadata.
      return [...new Map(assets.map(a => [normalizeUrl(a.url), { ...a, normalized: normalizeUrl(a.url), linkText: a.linkText || a.text || '', sourcePageUrl: url }])).values()];
    },
    findSubPages: ($, url) => findEventLinks($, url, new Set([normalizeUrl(url)])).pages,
    processAssets: async (assets, meta, limit, cutoffReached) => {
      const results = [];
      const events = await ocrOfficeAssets(assets, meta, KANTO_PREFS.has(meta.pref) ? Math.max(3, limit) : limit, results, cutoffReached);
      return { events, results, deferred: Math.max(0, (results.eligible || 0) - results.length), ignored: results.ignored || 0 };
    },
  });
  officeCrawlReport.pages = result.pages;
  for (const p of pages.slice(maxPages)) officeCrawlReport.pages.push({ ...p, status: 'not_visited', reason: 'configured_limit', ocr: { status: 'not_attempted', results: [] } });
  const deduped = markDuplicates(result.events).filter(e => !e.duplicate_candidate);
  console.log(`[OfficeOCR] 全国・関東巡回完了: HTML取得 ${result.pages.filter(p => p.status === 'fetched').length} / 失敗 ${result.pages.filter(p => p.status === 'fetch_failed').length} / 未巡回 ${result.pages.filter(p => p.status === 'not_visited').length} / イベント ${deduped.length}件`);
  return deduped;
}

/**
 * 関東各事務所の個別ページを毎回巡回し、日付入り／イベント系チラシを OCR して
 * 将来イベントを抽出する。候補チラシが無いページは即スキップ（高速）。
 * 同一チラシは assetCache によりOCRが一度きりになるため、繰り返し巡回しても安価。
 * 戻り値: events[]（pref / source_type:'office_crawl' 付き）
 */
function extractKantoOfficeCandidateAssets($, url) {
  const EVENT_KW = /イベント|説明会|見学|体験|公開|フェス|まつり|祭|相談会|ブース|出張|広報/;
  const SKIP_ASSET = /logo|icon|banner|btn|common|arrow|header|footer|sns|^tw$|^fb$|insta|youtube|map_|sitemap/i;
  const candidates = [];
      $('a[href], img[src]').each((_i, el) => {
        const href = $(el).attr('href') || $(el).attr('src') || '';
        if (!/\.(pdf|jpe?g|png)/i.test(href) || SKIP_ASSET.test(href)) return;
        let abs; try { abs = new URL(href, url).href; } catch { return; }
        const text = (($(el).attr('alt') || '') + ' ' + ($(el).text() || '')).replace(/\s+/g, ' ').trim();
        if (isExcludedSource({ url: abs, text })) return;
        // ファイル名の日付は開催日のことも掲載日のこともある（神奈川「kawa8.12.1.jpg」は 12/1 に載せた 12/15 の説明会）。
        // 先の日付・最近の日付なら読み、古いものだけ読まない（shared/flyerFileDate.cjs）
        const fileDate = flyerFileDate(abs);
        if (fileDate) {
          if (shouldOcrDatedFlyer(fileDate, jstTodayStr())) candidates.push({ url: abs, text, forceOcr: true });
          return;
        }
        // 日付なしでもイベント系の PDF はチラシの可能性が高いので対象にする。
        // 画像（PNG/JPG）はカレンダー見出し等のUI装飾が多く誤検出するため除外。
        if (/\.pdf/i.test(abs) && EVENT_KW.test(text)) candidates.push({ url: abs, text, forceOcr: true });
      });


  return candidates.map(a => ({ ...a, normalized: normalizeUrl(a.url), linkText: a.text,
    type: isPdfUrl(a.url) ? 'pdf' : 'image', sourcePageUrl: url }));
}

/**
 * 各地本トップページを自動探索し、イベントチラシが掲載されているサブページを発見して
 * PDF/画像をOCRでイベント情報として抽出する。
 *
 * 取得できなかった場合は「公式ページ参照」スタブイベントを生成する。
 * 戻り値: events[] (pref フィールド付き)
 */
async function scrapeOfficeAssets(withFreshContext, cutoff) {
  if (!await hasAnyOcrEngine()) {
    console.log('[OfficeOCR] 利用可能なOCRエンジンがないためスキップ');
    return { events: [], exploredHqPrefs: new Set() };
  }
  if (!withFreshContext) {
    console.log('[OfficeOCR] Playwright コンテキスト未提供（モックモード）のためスキップ');
    return { events: [], exploredHqPrefs: new Set() };
  }

  // ── offices.json から地本HQ情報とURL→prefマップを構築 ──────────
  let hqEntries    = [];    // { pref, url, name }
  let urlToPref    = {};    // normalizedUrl → pref
  try {
    const officesData = JSON.parse(fs.readFileSync(OFFICES_PATH, 'utf8'));
    for (const o of officesData.offices) {
      if (!o.url) continue;
      const norm = normalizeUrl(o.url);
      if (norm) urlToPref[norm] = o.pref;
      if (o.type === 'hq') hqEntries.push({ pref: o.pref, url: o.url, name: o.name });
    }
  } catch { /* offices.json がなければスキップ */ }

  // 兵庫は専用パーサーがイベントページを直接解析し、必要なチラシだけOCRする。
  // 説明会は document-only、募集窓口も document-only で別途取得するため、
  // 汎用HQ探索は同じ公式サイトを再訪してロゴ/ナビ/PDF等まで候補化するだけで重複する。
  // 相手サイトへの不要なアクセスを避けるため、兵庫HQは汎用探索の対象外とする。
  const beforeHyogoSkip = hqEntries.length;
  hqEntries = hqEntries.filter(h => h.pref !== 'hyogo');
  if (hqEntries.length !== beforeHyogoSkip) {
    console.log('[OfficeOCR] 兵庫HQは専用HTML/OCR＋document-only募集窓口で処理するため汎用HQ探索を省略');
  }

  // ── 既スクレイプURL集合（自動探索の重複除去に使用） ──────────────
  const alreadyScraped = new Set(
    Object.values(URLS).map(u => normalizeUrl(u)).filter(Boolean)
  );

  const todayJST  = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const allEvents = [];
  const exploredPages = new Set(); // このrun内で訪問済み
  const exploredHqPrefs = new Set(); // このrunで実際にHQ探索した地本（前回データ維持の判定用）

  // ── 各地本HQから1レベル自動探索（タイムアウト対策で上限あり） ──────
  const MAX_PAGES_PER_HQ  = 4; // 1地本あたり最大探索ページ数（東京は9件あるため4に拡張）
  const MAX_ASSETS_PER_PAGE = 3; // 1ページあたり最大OCRアセット数
  // 時間上限は HQ_EXPLORE_TIMEOUT_MIN（分）で上書き可能（手動の補完実行用）
  const timeoutMin = Number.parseFloat(process.env.HQ_EXPLORE_TIMEOUT_MIN || '');
  const EXPLORE_TIMEOUT_MS = (Number.isFinite(timeoutMin) ? timeoutMin : 25) * 60 * 1000;
  const exploreStart = Date.now();

  // HQ_EXPLORE_PREFS（カンマ区切りpref）指定時は対象地本を限定（取りこぼしの補完実行用）
  const onlyPrefs = (process.env.HQ_EXPLORE_PREFS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (onlyPrefs.length) {
    hqEntries = hqEntries.filter(h => onlyPrefs.includes(h.pref));
    console.log(`[OfficeOCR] HQ_EXPLORE_PREFS 指定により ${hqEntries.length} 地本に限定: ${hqEntries.map(h => h.pref).join(',')}`);
  } else if (hqEntries.length > 1) {
    // 時間上限内で全地本を回りきれないため、開始位置を実行ごとにローテーションする。
    // 固定順（北→南）だと毎回同じ地点で打ち切られ、西日本のHQが一度も探索されない。
    // ずらし方は地本ループと同じ shared/scrapeDeadline.cjs の rotationOffset に集約。
    const offset = rotationOffset(hqEntries.length, { runNumber: process.env.GITHUB_RUN_NUMBER });
    hqEntries = [...hqEntries.slice(offset), ...hqEntries.slice(0, offset)];
    console.log(`[OfficeOCR] HQ探索の開始位置: ${offset}番目（${hqEntries[0].name}）から`);
  }

  for (const hq of hqEntries) {
    if (Date.now() - exploreStart > EXPLORE_TIMEOUT_MS) {
      console.log('[OfficeOCR] 時間上限に達したため探索を中断します');
      break;
    }
    // 探索そのものの上限（25分）とは別に、配信スロットの期限でも打ち切る
    if (cutoff && cutoff.reached()) {
      console.warn('[OfficeOCR] 時間切れのため HQ 探索を打ち切ります');
      break;
    }
    console.log(`[OfficeOCR] 探索: ${hq.name} (${hq.pref}) ${hq.url}`);

    // Playwright ステルスコンテキストで地本トップページを取得
    const $ = await withFreshContext(ctx => fetchPagePlaywright(ctx, hq.url));
    if (!$) { await sleep(BETWEEN_PAGES_MS); continue; }
    exploredHqPrefs.add(hq.pref);

    // イベント系リンクを分類（HTMLページ / PDF・画像の直接リンク）
    const skip                    = new Set([...alreadyScraped, ...exploredPages]);
    // リンクは実際に表示したページ（転送用ページなら転送先）の URL を基準に組み立てる
    // （宮城: /pco/miyagi/ → miyagitop/index.html。転送前を基準にすると event.html 等が 404 になっていた）
    const { pages: subPages, assets: directAssets } = findEventLinks($, pageFinalUrl(hq.url), skip);
    console.log(`  サブページ候補: ${subPages.length}件 / 直接アセット: ${directAssets.length}件`);

    await sleep(BETWEEN_PAGES_MS);

    /**
     * アセット群に対してOCRを実行し、日付付きイベントを生成する。
     * @param {Array} assets - sortByPriority 済みアセット配列
     * @param {string} sourceUrl - スタブの url に使うページURL
     * @param {string} pref
     */
    // 全アセットを試してから成否を判断
    async function processAssets(assets, sourceUrl, pref) {
      const prefCode = (pref || 'xx').slice(0, 2);
      let foundAtLeastOne = false;

      for (const asset of assets) {
        const ocr    = await ocrFlyerFull(asset.url);
        await sleep(2000);
        if (ocr) markRevisited(asset.url);
        const parsed = ocr ? parseOcrDate(ocr.date) : null;

        if (parsed && !isPast(parsed.dateStr)) {
          const title = (ocr.title && fixOcrTitle(safeStr(ocr.title))) || asset.text || asset.linkText || '(タイトル不明)';
          allEvents.push({
            id:             `${prefCode}-off-${parsed.dateStr.replace(/-/g, '')}-${titleHash(parsed.dateStr, title)}`,
            pref,
            date:           parsed.dateStr,
            weekday:        parsed.weekday,
            title,
            place:          safeStr(ocr.place) || '',
            address:        '',
            time:           safeStr(ocr.time)  || '',
            category:       guessCategory(toHalfWidth(title)),
            tag:            guessTag(title),
            url:            asset.url,
            notes:          ocr.notes || null,
            ageRequirement: safeStr(ocr.ageRequirement) || null,
            deadline:       safeStr(ocr.deadline)       || null,
            source_type:    'office_ocr',
            source_path:    'hq_flyer', // 地本HQのチラシ探索由来（前回データ維持の判定に使う）
          });
          foundAtLeastOne = true;
          console.log(`    ✓ ${parsed.dateStr} ${title.slice(0, 30)}`);
        }
      }

      // ※ 以前はここで「${hq.name}のイベント情報」等の公式ページ参照スタブ
      //   （source_type: office_notice, date=当日）を生成していたが、廃止した。
      //   偽の開催日（毎回スクレイプ当日）を持つ疑似イベントが「本日開催」と
      //   誤表示され、実イベントと紛らわしいため（2026-07-02 ユーザー報告）。
      //   イベントが取得できない地本は素直に0件とし、公式サイトへの誘導は
      //   UI/静的ページ（県ページの事務所一覧）が担う。
      if (!foundAtLeastOne) {
        console.log(`    - 日付付きイベントなし: ${sourceUrl.split('/').slice(-2).join('/')}`);
      }
    }

    // ── 直接PDF/画像リンクをOCR（上限MAX_ASSETS_PER_PAGE） ────────
    if (directAssets.length > 0) {
      const sorted  = sortByPriority(directAssets);
      const highMed = sorted.filter(a => a.priority !== 'low').slice(0, MAX_ASSETS_PER_PAGE);
      if (highMed.length > 0) {
        const pref = urlToPref[normalizeUrl(hq.url)] || hq.pref;
        console.log(`  直接アセット ${highMed.length}件をOCR中...`);
        await processAssets(highMed, hq.url, pref);
      }
    }

    // ── HTMLサブページを探索してアセット抽出（上限MAX_PAGES_PER_HQ） ─
    let hqPageCount = 0;
    for (const { url: subUrl, text: linkText } of subPages) {
      if (hqPageCount >= MAX_PAGES_PER_HQ) break;
      if (exploredPages.has(subUrl)) continue;
      exploredPages.add(subUrl);
      hqPageCount++;

      const $sub = await withFreshContext(ctx => fetchPagePlaywright(ctx, subUrl));
      if (!$sub) { await sleep(3000); continue; }

      const assets  = sortByPriority(extractAssets($sub, pageFinalUrl(subUrl)));
      const highMed = assets.filter(a => a.priority !== 'low').slice(0, MAX_ASSETS_PER_PAGE);
      if (highMed.length === 0) { await sleep(3000); continue; }

      console.log(`  ${subUrl.split('/').slice(-2).join('/')} → 高中アセット ${highMed.length}件`);
      const pref = urlToPref[normalizeUrl(subUrl)] || urlToPref[normalizeUrl(hq.url)] || hq.pref;
      await processAssets(highMed, subUrl, pref);
      await sleep(BETWEEN_PAGES_MS);
    }
    await sleep(BETWEEN_PAGES_MS);
  }

  console.log(`[OfficeOCR] 合計 ${allEvents.length} 件`);
  return { events: allEvents, exploredHqPrefs };
}

// ── メイン処理 ───────────────────────────────────────────────

/** PREF_TASKS を今回の開始位置から並べ替える（ずらし方は shared/scrapeDeadline.cjs） */
function rotateTasks(tasks) {
  const offset = rotationOffset(tasks.length, { runNumber: process.env.GITHUB_RUN_NUMBER });
  if (!offset) return tasks;
  const rotated = [...tasks.slice(offset), ...tasks.slice(0, offset)];
  console.log(`[順番] 今回は「${rotated[0].label}」から開始します（${offset}番目。時間切れの偏りを防ぐため実行ごとにずらす）`);
  return rotated;
}

// ── 配信枠（08:00〜09:00 等）に間に合わせるための打ち切り（カットオフ） ──
// 期限は shared/scrapeDeadline.cjs が cron から決める（枠の終わりから逆算）。
// 期限が無い（手動実行・起動が遅すぎる）場合は無効になり、従来どおり最後まで走る。
function createCutoff() {
  const override = Number.parseInt(process.env.SCRAPE_DEADLINE_EPOCH || '', 10);
  let deadlineMs = Number.isFinite(override) && override > 0 ? override : null;
  let info = null;

  if (deadlineMs === null) {
    info = resolveDeadline({ schedule: process.env.SCRAPE_SCHEDULE || '', nowMs: Date.now() });
    deadlineMs = info.deadlineMs;
  }

  if (deadlineMs === null) {
    const why = info && info.reason === 'too-late'
      ? `起動が遅く残り ${Math.round(info.availableMinutes)} 分しかないため（打ち切ると更新できる地本がわずかで、枠を守る意味がない）`
      : '狙う配信枠が無いため（手動実行など）';
    console.log(`[カットオフ] 無効: ${why}。最後まで実行します`);
    return { enabled: false, deadlineMs: null, hit: false, reached: () => false };
  }

  const state = {
    enabled: true,
    deadlineMs,
    hit: false,
    reached() {
      if (Date.now() < deadlineMs) return false;
      if (!state.hit) {
        state.hit = true;
        console.warn(`[カットオフ] 期限（JST ${jstHm(deadlineMs)}）に達しました。ここまでの結果で公開します`);
      }
      return true;
    },
  };
  const left = Math.round((deadlineMs - Date.now()) / 60000);
  const win = info && info.targetMs
    ? `配信枠 JST ${jstHm(info.targetMs)}〜${jstHm(info.windowEndMs)} / `
    : '';
  console.log(`[カットオフ] ${win}期限 JST ${jstHm(deadlineMs)}（あと約 ${left} 分）まで取得し、間に合わない分は前回データを維持します`);
  return state;
}

/** epoch(ms) を JST の HH:MM で表示する（ログ用） */
function jstHm(ms) {
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(11, 16);
}

// ── 地本の取得タスク一覧 ────────────────────────────────────────
// 以前は50地本ぶんの try/catch を直線的に並べていた。次の2つのために、
// 順番に並べた表にして1本のループで回す形へ変えた（並び順は従来と同一）。
//   ・時間切れになったらそこで打ち切れる（shared/scrapeDeadline.cjs のカットオフ）
//   ・実行ごとに開始位置をずらせる（打ち切りが常に同じ地本に当たるのを防ぐ）
//
// run は地本ごとの取得処理。既定では地本ごとに新しいブラウザコンテキストを渡す
// （共有セッションだと Cloudflare に検知されるため）。iCal のようにブラウザが
// 要らないものは noBrowser: true を付けて、無駄なコンテキスト生成を避ける。
const PREF_TASKS = [
  // 北海道
  { key: 'sapporo',   label: '札幌',  run: ctx => fetchSapporo(ctx) },
  { key: 'asahikawa', label: '旭川',  run: ctx => fetchHtmlPref(ctx, '旭川', URLS.asahikawa, parseAsahikawa) },
  { key: 'obihiro',   label: '帯広',  run: ctx => fetchObihiro(ctx) },
  { key: 'hakodate',  label: '函館',  run: ctx => fetchHtmlPref(ctx, '函館', URLS.hakodate, parseHakodate) },
  // 東北
  { key: 'miyagi',    label: '宮城',  run: ctx => fetchMiyagi(ctx) },
  { key: 'aomori',    label: '青森',  run: ctx => fetchAomori(ctx) },
  { key: 'iwate',     label: '岩手',  run: ctx => fetchIwate(ctx) },
  { key: 'yamagata',  label: '山形',  run: ctx => fetchYamagata(ctx) },
  { key: 'fukushima', label: '福島',  run: ctx => fetchFukushima(ctx) },
  { key: 'akita',     label: '秋田',  noBrowser: true, run: () => fetchAkita() },
  // 関東
  { key: 'kanagawa',  label: '神奈川', run: ctx => fetchKanagawa(ctx) },
  { key: 'tokyo',     label: '東京',  run: ctx => fetchTokyo(ctx) },
  { key: 'saitama',   label: '埼玉',  run: ctx => fetchSaitama(ctx) },
  { key: 'gunma',     label: '群馬',  run: ctx => fetchGunma(ctx) },
  { key: 'ibaraki',   label: '茨城',  run: ctx => fetchIbaraki(ctx) },
  { key: 'chiba',     label: '千葉',  run: ctx => fetchChiba(ctx) },
  { key: 'tochigi',   label: '栃木',  run: ctx => fetchTochigi(ctx) },
  // 中部
  { key: 'niigata',   label: '新潟',  run: ctx => fetchNiigata(ctx) },
  { key: 'toyama',    label: '富山',  run: ctx => fetchToyama(ctx) },
  { key: 'ishikawa',  label: '石川',  run: ctx => fetchIshikawa(ctx) },
  { key: 'fukui',     label: '福井',  run: ctx => fetchFukui(ctx) },
  { key: 'yamanashi', label: '山梨',  run: ctx => fetchYamanashi(ctx) },
  { key: 'nagano',    label: '長野',  noBrowser: true, run: () => fetchNagano() },
  { key: 'gifu',      label: '岐阜',  run: ctx => fetchGifu(ctx) },
  { key: 'shizuoka',  label: '静岡',  run: ctx => fetchShizuoka(ctx) },
  { key: 'aichi',     label: '愛知',  run: ctx => fetchAichi(ctx) },
  // 近畿
  { key: 'mie',       label: '三重',  run: ctx => fetchMie(ctx) },
  { key: 'shiga',     label: '滋賀',  run: ctx => fetchShiga(ctx) },
  { key: 'kyoto',     label: '京都',  run: ctx => fetchKyoto(ctx) },
  { key: 'osaka',     label: '大阪',  run: ctx => fetchOsaka(ctx) },
  { key: 'hyogo',     label: '兵庫',  run: ctx => fetchHyogo(ctx) },
  { key: 'nara',      label: '奈良',  run: ctx => fetchNara(ctx) },
  { key: 'wakayama',  label: '和歌山', run: ctx => fetchWakayama(ctx) },
  // 四国
  { key: 'ehime',     label: '愛媛',  run: ctx => fetchHtmlPref(ctx, '愛媛', URLS.ehime, parseEhime) },
  { key: 'kagawa',    label: '香川',  run: ctx => fetchHtmlPref(ctx, '香川', URLS.kagawa, parseKagawa) },
  { key: 'kochi',     label: '高知',  run: ctx => fetchHtmlPref(ctx, '高知', URLS.kochi, parseKochi) },
  { key: 'tokushima', label: '徳島',  run: ctx => fetchHtmlPref(ctx, '徳島', URLS.tokushima, parseTokushima) },
  // 中国
  { key: 'tottori',   label: '鳥取',  run: ctx => fetchHtmlPref(ctx, '鳥取', URLS.tottori, parseTottori) },
  { key: 'shimane',   label: '島根',  run: ctx => fetchHtmlPref(ctx, '島根', URLS.shimane, parseShimane) },
  { key: 'okayama',   label: '岡山',  run: ctx => fetchHtmlPref(ctx, '岡山', URLS.okayama, parseOkayama) },
  { key: 'hiroshima', label: '広島',  run: ctx => fetchHiroshima(ctx) },
  { key: 'yamaguchi', label: '山口',  run: ctx => fetchHtmlPref(ctx, '山口', URLS.yamaguchi, parseYamaguchi) },
  // 九州・沖縄
  { key: 'fukuoka',   label: '福岡',  run: ctx => fetchHtmlPref(ctx, '福岡', URLS.fukuoka, parseFukuoka) },
  { key: 'saga',      label: '佐賀',  run: ctx => fetchHtmlPref(ctx, '佐賀', URLS.saga, parseSaga) },
  { key: 'nagasaki',  label: '長崎',  run: ctx => fetchHtmlPref(ctx, '長崎', URLS.nagasaki, parseNagasaki) },
  { key: 'kumamoto',  label: '熊本',  run: ctx => fetchHtmlPref(ctx, '熊本', URLS.kumamoto, parseKumamoto) },
  { key: 'oita',      label: '大分',  run: ctx => fetchHtmlPref(ctx, '大分', URLS.oita, parseOita) },
  { key: 'miyazaki',  label: '宮崎',  run: ctx => fetchHtmlPref(ctx, '宮崎', URLS.miyazaki, parseMiyazaki) },
  { key: 'kagoshima', label: '鹿児島', run: ctx => fetchHtmlPref(ctx, '鹿児島', URLS.kagoshima, parseKagoshima) },
  { key: 'okinawa',   label: '沖縄',  run: ctx => fetchHtmlPref(ctx, '沖縄', URLS.okinawa, parseOkinawa) },
];

async function main() {
  const isMock = process.argv.includes('--mock');

  // ── モックモード ──
  if (isMock) {
    console.log('[mock] HTTP アクセスなしでサンプルデータを出力します');
    const output = { ...MOCK_DATA, updatedAt: nowJST() };
    await writeOutput(output);
    console.log('[mock] 完了');
    return;
  }

  // ── リプレイモード（開発・検証用）──
  // 保存しておいたスクレイプ結果（events.json と同じ形）を、公開処理（writeOutput: 整形・検疫・
  // 前回値保護・status・出力）にだけ通す。HTTP アクセスなし。前回データは現在の public/data/events.json。
  // 例: 事故時のデータを再生して非退行の保護が効くか確かめる
  //   git show <前回>:public/data/events.json > public/data/events.json
  //   git show <事故回>:public/data/events.json > /tmp/scraped.json
  //   node scraper/index.js --replay /tmp/scraped.json
  const replayIdx = process.argv.indexOf('--replay');
  if (replayIdx >= 0) {
    const file = process.argv[replayIdx + 1];
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(`[replay] ${file} を公開処理に通します（HTTP アクセスなし）`);
    await writeOutput({ ...data, updatedAt: nowJST() });
    return;
  }

  // ── 実スクレイピングモード ──
  // 地本ごとの取得結果と失敗フラグ（キーは PREF_TASKS の key）
  const prefEvents = {};
  const prefErrors = {};
  for (const t of PREF_TASKS) { prefEvents[t.key] = []; prefErrors[t.key] = false; }
  // 時間切れ・限定実行で取得しなかった地本。
  // 限定実行でも前回データを確実に維持するため、対象外地本は skipped 扱いにする。
  const prefSkipped = [];
  const onlyPrefKeys = (process.env.SCRAPE_ONLY_PREFS || '')
    .split(',').map(v => v.trim()).filter(Boolean);
  const onlyPrefSet = new Set(onlyPrefKeys);
  const activeTasks = onlyPrefSet.size
    ? PREF_TASKS.filter(t => onlyPrefSet.has(t.key))
    : PREF_TASKS;
  if (onlyPrefSet.size && activeTasks.length === 0) {
    throw new Error(`SCRAPE_ONLY_PREFS に有効な地本がありません: ${onlyPrefKeys.join(',')}`);
  }
  if (onlyPrefSet.size) {
    const inactive = PREF_TASKS.filter(t => !onlyPrefSet.has(t.key));
    prefSkipped.push(...inactive);
    console.log(`[限定実行] 対象: ${activeTasks.map(t => t.label).join('・')} / その他 ${inactive.length} 地本は前回データ維持`);
  }

  // 配信スロットに間に合わせるための打ち切り
  const cutoff = createCutoff();

  let officeEvents    = [];
  let hqExploredPrefs = new Set(); // このrunでHQ探索した地本（未探索地本は前回officeイベントを維持）
  let kantoOfficeEvents = [];

  const browser = await chromium.launch({ headless: true, args: launchArgs() });

  // 地本ごとに新規コンテキストを生成する（Cookie 等を地本の間で持ち越さない）
  async function withFreshContext(fn) {
    const ctx = await createScraperContext(browser);
    try { return await fn(ctx); }
    finally { await ctx.close(); }
  }

  try {
    // ── 地本を順に取得（時間切れなら打ち切り） ──────────────
    // 開始位置は実行ごとにずらす。固定順のままだと打ち切りが常に後半
    // （九州・沖縄）に当たり、そこだけ更新されなくなるため。
    const order = rotateTasks(activeTasks);
    for (let i = 0; i < order.length; i++) {
      const task = order[i];
      if (cutoff.reached()) {
        // 残りは前回データを引き継ぐ（取得失敗時と同じ扱い＝イベントは消えない）
        prefSkipped.push(...order.slice(i));
        console.warn(`[カットオフ] 時間切れのため残り ${order.length - i} 地本を見送ります: ${prefSkipped.map(t => t.label).join('・')}`);
        break;
      }
      if (i > 0) {
        console.log(`[wait] ${BETWEEN_PAGES_MS / 1000} 秒待機...`);
        await sleep(BETWEEN_PAGES_MS);
      }
      try {
        prefEvents[task.key] = task.noBrowser
          ? await task.run()
          : await withFreshContext(ctx => task.run(ctx));
      } catch (err) {
        console.error(`[${task.label}] 取得失敗: ${err.message}`);
        prefErrors[task.key] = true;
      }
    }

    // ── OCR による補完（PDF / 画像） ──────────────────────
    // 岩手・青森は掲載が PDF 中心なので PDF から、それ以外は画像チラシから拾う。
    // 各地本の本体イベントの時刻・締切・対象は、チラシの OCR でしか取れないものが多い
    // （東京・埼玉など）。そのため重い募集案内所巡回より**先に**行う。以前は巡回の後に置いていたため、
    // 巡回で時間を使い切った回に全地本の補完が見送られ、時刻・締切・年齢条件が空で公開された（2026-09-23）。
    // OCR 結果は画像の内容ハッシュでキャッシュされるので、変化の無いチラシは即時に終わる。
    // 時間切れになったら、そこまで補完できた分で先へ進む（取れなかった項目は writeOutput が前回値で保護する）。
    // 取得失敗・見送りで前回データを使う地本はこの時点では空（補完済みの前回値をそのまま使う）。
    {
      const PDF_OCR_PREFS = new Set(['iwate', 'aomori']);
      let done = 0;
      for (const t of activeTasks) {
        if (prefEvents[t.key].length === 0) continue;
        if (cutoff.reached()) {
          console.warn(`[カットオフ] 時間切れのため残り ${activeTasks.length - done} 地本の OCR 補完を見送ります（取れなかった項目は前回値で保護）`);
          break;
        }
        prefEvents[t.key] = PDF_OCR_PREFS.has(t.key)
          ? await enrichWithPdfOcr(prefEvents[t.key])
          : await enrichWithOcr(prefEvents[t.key]);
        done++;
      }
    }

    // ── 募集案内所ページから PDF/画像 OCR でイベントを収集 ────────
    // browser.close() の前に呼ぶ必要あり（Playwright が必要なため）
    // Verified office/event URLs precede broad HQ discovery so the latter cannot
    // consume the entire office budget. Every office still obeys the deadline.
    console.log('[wait] 確認済みイベントHTML・募集窓口の巡回を開始します...');
    try { officeEvents = await crawlNationwideOffices(withFreshContext, cutoff); }
    catch (err) { console.warn(`[OfficeOCR] 全国募集窓口巡回失敗: ${err.message}`); officeCrawlReport.error = err.message; }
    const officeScrape = await scrapeOfficeAssets(withFreshContext, cutoff);
    officeEvents.push(...officeScrape.events);
    hqExploredPrefs = officeScrape.exploredHqPrefs;
  } finally {
    await browser.close();
    officeCrawlReport.checkedAt = nowJST();
    fs.writeFileSync(path.join(__dirname, 'office-crawl-report.json'), JSON.stringify(officeCrawlReport, null, 2));
  }

  // 全地本エラーの場合のみ終了
  // 取得を試みた地本が全滅した場合のみ中止する。
  // 時間切れで見送った地本（prefSkipped）は「失敗」ではないので数に入れない
  // （カットオフ直後に打ち切られただけで全滅と誤判定しないため）。
  const attempted = PREF_TASKS.filter(t => !prefSkipped.includes(t));
  if (attempted.length > 0 && attempted.every(t => prefErrors[t.key])) {
    console.warn('[警告] 取得を試みた全地本でエラーが発生しました。ファイルを更新しません。');
    process.exit(1);
  }
  if (attempted.length === 0) {
    console.warn('[警告] 時間切れで1地本も取得できませんでした。ファイルを更新しません。');
    process.exit(1);
  }

  // エラーになった地本は既存 events.json のデータを引き継ぐ（空配列で上書きしない）
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')); } catch { /* ファイル未存在は無視 */ }

  // ── 募集案内所イベントの前回データ維持 ──────────────────────────
  // HQ探索・全国巡回・関東巡回はいずれも時間上限・打ち切りがあり、1runで全情報源は回らない。
  // 前回の office イベント（office_notice除く）は、その情報源（ページ/チラシURL）を
  // 今回読み直した場合に限って最新の巡回結果に置き換え、読み直せなかったものは維持する
  // （「巡回された回だけイベントが現れる」ちらつき・途中打ち切りによる消失を防ぐ）。
  // 例外: HQ探索由来のチラシ（source_path: 'hq_flyer' の office_ocr。印の無い古いデータは id の -off-）は、その地本のHQを探索した回は
  // 最新の探索結果を正とする（掲載から外れたチラシはページを読んでも URL が出てこないため）。
  // 過去日付・不正タイトルは writeOutput の最終フィルタで除外される。
  {
    const officeIds = new Set([...officeEvents, ...kantoOfficeEvents].map(e => e.id));
    let kept = 0;
    for (const [key, arr] of Object.entries(prev)) {
      if (!Array.isArray(arr)) continue;
      for (const e of arr) {
        const st = e.source_type || '';
        if (!st.startsWith('office_') || st === 'office_notice') continue;
        if (!e.date || !e.id || officeIds.has(e.id)) continue;
        if (wasRevisited(e.url)) continue; // 今回読み直した情報源 → 最新の巡回結果が正
        // 取得経路の印（source_path）で判定する。ID は前回のものを引き継ぐことがあり接頭辞では決められない。
        // 印の無い古いデータだけ従来どおり ID の -off- で判定する
        const hqFlyer = st === 'office_ocr'
          && (e.source_path ? e.source_path === 'hq_flyer' : String(e.id).includes('-off-'));
        if (hqFlyer && hqExploredPrefs.has(key)) continue;
        officeEvents.push(e);
        officeIds.add(e.id);
        kept++;
      }
    }
    if (kept) console.log(`[OfficeOCR] 今回読み直せなかった情報源の前回officeイベント ${kept} 件を維持`);
  }

  // ── 取得できなかった地本は前回データを維持する ────────────
  // 「取得失敗」と「時間切れで見送り」は原因が違うだけで、扱いは同じ。
  // ここで前回データに戻さないと、公開時にその地本のイベントが丸ごと消える。
  {
    const skippedKeys = prefSkipped.map(t => t.key);
    const labels = Object.fromEntries(PREF_TASKS.map(t => [t.key, t.label]));
    const carryOver = keysNeedingCarryOver({
      keys: PREF_TASKS.map(t => t.key),
      errors: prefErrors,
      skippedKeys,
    });
    for (const key of carryOver) {
      const why = onlyPrefSet.size && !onlyPrefSet.has(key)
        ? '限定実行の対象外'
        : (skippedKeys.includes(key) ? '時間切れ' : 'エラー');
      console.warn(`[${labels[key]}] ${why}のため前回データを維持します`);
      prefEvents[key] = prev[key] ?? [];
    }
  }

  // officeEvents は try ブロック内（browser.close前）で収集済み

  // imageUrl は最終出力に含めない（内部用フィールド）
  const strip = ev => {
    const { imageUrl: _, _flyerUrl: __, duplicate_candidate: _d, duplicate_of: _do, ...rest } = ev;
    rest.title = finalizeTitle(rest.title, rest.source_type); // 収集後にタイトルを整形
    return rest;
  };

  // 日付 → その日の既存イベント（同日照合用。O(n)）
  function eventsByDate(list) {
    const m = new Map();
    for (const e of list) { if (!m.has(e.date)) m.set(e.date, []); m.get(e.date).push(e); }
    return m;
  }
  // 既存（地本側）に同じイベントの別表記があるか（shared/titleQuality の isLikelySameEvent）
  const hasSameDayTwin = (sameDay, e) => (sameDay.get(e.date) || []).some(x => isLikelySameEvent(x, e));

  // 関東の先回り巡回で得た事務所イベントを、中央ページの既存イベントへ統合する。
  // 中央ページと事務所ページで同一イベントが重複しないよう、id だけでなく
  // 「日付＋タイトル先頭」「日付＋場所先頭」でも重複判定して除外する。
  function mergeKantoOfficeEvents(existing, pref) {
    const crawled = kantoOfficeEvents.filter(e => e.pref === pref);
    if (!crawled.length) return existing;
    const norm = s => (s || '').replace(/\s+/g, '').replace(/[（(].*?[）)]/g, '');
    const ids   = new Set(existing.map(e => e.id));
    const tKeys = new Set(existing.map(e => `${e.date}|${norm(e.title).slice(0, 8)}`));
    const pKeys = new Set(existing.filter(e => e.place).map(e => `${e.date}|${norm(e.place).slice(0, 8)}`));
    const sameDay = eventsByDate(existing);
    const add = crawled.filter(e => {
      if (ids.has(e.id)) return false;
      if (hasSameDayTwin(sameDay, e)) return false;
      if (tKeys.has(`${e.date}|${norm(e.title).slice(0, 8)}`)) return false;
      if (e.place && pKeys.has(`${e.date}|${norm(e.place).slice(0, 8)}`)) return false;
      return true;
    });
    if (!add.length) return existing;
    console.log(`[${pref}] 事務所巡回から ${add.length}件を追加`);
    return markDuplicates([...existing, ...add]);
  }

  // 都道府県ごとのイベントに事務所スクレイプ結果をマージ（重複除去込み）
  function mergeOfficeEvents(existing, pref) {
    const fromOffice = officeEvents.filter(e => e.pref === pref);
    if (!fromOffice.length) return existing;
    const allIds = new Set(existing.map(e => e.id));
    const norm = s => (s || '').replace(/\s+/g, '').replace(/[（(].*?[）)]/g, '');
    const tKeys = new Set(existing.map(e => `${e.date}|${norm(e.title).slice(0, 8)}`));
    const pKeys = new Set(existing.filter(e => e.place).map(e => `${e.date}|${norm(e.place).slice(0, 8)}`));
    const sameDay = eventsByDate(existing);
    const deduped = fromOffice.filter(e => {
      if (allIds.has(e.id)) return false;
      // 同じ日に同じイベントの別表記がある（「広報活動 ふじざくらFC」と「ふじざくらＦＣ」）→ 地本側を優先
      if (hasSameDayTwin(sameDay, e)) return false;
      // 既存イベントがある地本にはスタブを追加しない（通知ノイズ防止）
      if (e.source_type === 'office_notice' && existing.length > 0) return false;
      if (tKeys.has(`${e.date}|${norm(e.title).slice(0, 8)}`)) return false;
      if (e.place && pKeys.has(`${e.date}|${norm(e.place).slice(0, 8)}`)) return false;
      return true;
    });
    if (!deduped.length) return existing;
    return markDuplicates([...existing, ...deduped]);
  }

  function mergeAllOfficeEvents(existing, pref) {
    const withKanto = KANTO_PREFS.has(pref) ? mergeKantoOfficeEvents(existing, pref) : existing;
    return mergeOfficeEvents(withKanto, pref);
  }

  const output = {
    // PREF_TASKS の並び（＝従来の出力順）でキーを組み立てる。
    // 時間切れ・取得失敗の地本は prefEvents が空配列のままで、
    // mergeAllOfficeEvents → writeOutput の「前回データ引き継ぎ」に乗る。
    ...Object.fromEntries(PREF_TASKS.map(t =>
      [t.key, mergeAllOfficeEvents(prefEvents[t.key], t.key)
        .filter(e => !officeAnchorDateMismatch(e))
        .map(strip)]
    )),
    updatedAt: nowJST(),
  };
  // OCRキャッシュを保存（スキャン済みURLを記録 → 次回以降の再スキャンを防ぐ）
  assetCache.save();
  // OCR層の稼働状況を書き出す（scrape.yml の「OCR稼働状況を確認」が読む）
  await probeOcrEngines();
  writeOcrStats();
  // カットオフの結果を残す（ワークフローが実行サマリと管理者通知に使う）
  writeCutoffReport(cutoff, prefSkipped);

  // 一次ソースで照合済みの追加イベント（data/verified-events.json）を合流させる。
  // 地本サイトに載らない基地の航空祭など。writeOutput の整形・検疫・重複統合・終了後の削除をそのまま通る
  try {
    const { mergeVerifiedEvents } = require('../shared/verifiedEvents.cjs');
    const vf = path.join(__dirname, '../data/verified-events.json');
    if (fs.existsSync(vf)) {
      const r = mergeVerifiedEvents(output, JSON.parse(fs.readFileSync(vf, 'utf8')).events, Object.keys(require('../shared/eventPage.cjs').PREF_LABELS));
      console.log(`[照合済み追加] ${r.added.length} 件を合流${r.errors.length ? `（不備 ${r.errors.length} 件: ${r.errors.join(' / ')}）` : ''}`);
      for (const e of r.errors) console.log(`::warning title=照合済み追加イベントの不備::${e}`);
    }
  } catch (err) {
    console.warn('[照合済み追加] 読み込みに失敗（スクレイプは続行）:', err.message);
  }

  await writeOutput(output, cutoff);
  // 段1〜3で使ったLLM結果を保存（次回は変化した分だけ呼ぶ）
  llmCache.save();
  llmClient.logStats();
  // 新規イベントを検出してプッシュ通知（非同期・失敗しても続行）
  await notifyNewEvents(prev, output).catch(err =>
    console.warn('[Push] notifyNewEvents エラー:', err.message)
  );
}

/** public/data/events.json に書き出す */
// ── 段2・段3: LLM を挟んだ検査と一次ソース再検査 ─────────────────
//
// 段2（検査・無料）: 各イベントを規定スキーマと突き合わせ、タイトル欄に
//   タイトルでない値（住所・部隊名のみ・案内文・ラベル行など）が入っていないか、
//   日付・時間・締切の書式が規定どおりかを調べる（shared/llmExtract.cjs の decideRecheck）。
//   ここは規則判定だけで済ませ、LLM は呼ばない＝疑わしい件にだけ費用をかける。
//
// 段3（再検査・LLM）: 段2が「怪しい」と判定し、かつ一次ソース（チラシ画像・PDF）を
//   持つイベントだけ、その資料を実際に読み直して抽出し直す。
//   - 差異があれば再抽出を採用する（一次ソースを直接見た結果なので照合済み扱い）
//   - 再検査しても必須項目（タイトル・日付）が埋まらなければ公開しない（検疫）
//   結果は events-llm-recheck.json に残し、後から検証できるようにする。
//
// 1実行あたりの再検査件数には上限を設ける（クォータの暴走防止）。
// 上限を超えた分は今回は手を触れず、従来どおりの判定のまま次回へ回す。
const LLM_RECHECK_LIMIT = Number(process.env.LLM_RECHECK_LIMIT || 30);

/**
 * イベントの一次ソース（チラシ画像 / PDF）を取得し、LLM に読み直させる。
 * 取得は downloadFile 経由（＝assetCache の条件付きGETに乗るので重複DLしない）。
 * @returns {Promise<Object|null>} normalizeLlmEvent 済みの再抽出結果
 */
/** 段3で読み直せる一次ソース（チラシ画像・PDF）を持つか。HTML ページは画像として読ませられないため対象外。 */
function hasRecheckableSource(ev) {
  const src = String(ev.imageUrl || ev.url || '');
  if (!/^https?:/i.test(src)) return false;
  return /\.pdf(\?|$)/i.test(src) || isImageUrl(src);
}

async function recheckFromPrimarySource(ev, prefLabel, today) {
  const src = String(ev.imageUrl || ev.url || '');
  if (!hasRecheckableSource(ev)) return null;

  const looksPdf = /\.pdf(\?|$)/i.test(src);

  let dl;
  try { dl = await downloadFile(src); } catch { return null; }
  if (!dl) return null;

  // 304（中身が変わっていない）はハッシュだけでキャッシュを引ける。
  // ただし段3でまだ読んだことの無い資料は、OCR 済み（＝条件付きGETの対象）でも本体が無い。
  // 以前はそのまま null を返しており、本番では再検査14件中11件が何もせず終わっていた
  // （2026-10-13 のログ: 再検査14件・画像の LLM 呼び出し0件）。本体を取り直して読む。
  if (!dl.buf) {
    const peek = llmClient.peekImageCache({ cacheKey: dl.hash, prefLabel });
    if (peek.hit) return peek.result;
    try { dl = await downloadFile(src, { conditional: false }); } catch { return null; }
    if (!dl || !dl.buf) return null;
  }

  let base64, mime;
  if (looksPdf || dl.mime === 'application/pdf') {
    const pages = await pdfToImages(dl.buf, 1);
    if (!pages || pages.length === 0) return null;
    base64 = pages[0].toString('base64');
    mime   = 'image/jpeg';
  } else {
    const prepared = await prepareImageForOcr(dl.buf, dl.mime, 'LLM再検査');
    if (!prepared.ok) return null;
    base64 = prepared.buf.toString('base64');
    mime   = prepared.mime;
  }

  return llmClient.extractEventFromImage(base64, mime, {
    cacheKey: dl.hash, prefLabel, today, label: 'LLM再検査',
  });
}

/**
 * 全イベントに段2の検査をかけ、必要なものだけ段3で再検査する。
 * data は破壊的に更新する（修正の採用・検疫マークの付与）。
 */
async function llmReviewEvents(data, today, keepFrom = '0000-00-00', timeCutoff = null) {
  // 見送り理由は件数と明細（skipped）の両方に残す。「要再検査なのに1件も再検査していない」ときに
  // 理由を後から追えるようにするため（理由別件数の合計＝ flagged − attempted になる）。
  const outcome = {
    checked: 0, flagged: 0, attempted: 0, corrected: 0,
    unverified: 0, noSource: 0, overBudget: 0, changes: [],
    skippedNoSource: 0, skippedNotEligible: 0, skippedProviderUnavailable: 0, skippedCutoff: 0,
    skipped: [],
  };
  const hasLlm = llmClient.hasLlm();
  if (!hasLlm) console.log('[LLM検査] APIキーが無いため再検査は行いません（要再検査の件数と理由だけ記録します）');
  const skip = (ev, key, reason, counter) => {
    outcome[counter]++;
    outcome.skipped.push({ id: ev.id, pref: key, reason });
  };

  let budget = LLM_RECHECK_LIMIT;

  for (const key of Object.keys(data)) {
    if (!Array.isArray(data[key])) continue;
    const list = data[key];
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      if (!ev || !ev.title) continue;
      // 終了から1週間を過ぎたものはこの後の公開判定で削除される。再検査の予算を使わない
      if ((ev.endDate || ev.date || '') < keepFrom) continue;
      outcome.checked++;

      const verdict = decideRecheck(ev);
      if (verdict.action !== 'recheck') continue;
      outcome.flagged++;

      if (!verdict.hasSource) { outcome.noSource++; skip(ev, key, 'no_source', 'skippedNoSource'); continue; }
      // 一次ソースが HTML ページ（チラシ画像・PDF ではない）なら読み直せない
      if (!hasRecheckableSource(ev)) { skip(ev, key, 'not_eligible', 'skippedNotEligible'); continue; }
      if (!hasLlm) { skip(ev, key, 'provider_unavailable', 'skippedProviderUnavailable'); continue; }
      if (budget <= 0) { outcome.overBudget++; outcome.skipped.push({ id: ev.id, pref: key, reason: 'over_budget' }); continue; }
      // 配信スロットの期限。段3は1件ずつ一次ソースを読み直すため時間がかかる。
      // 間に合わない分は再検査せず、従来の規則判定のまま公開する（品質の上乗せを諦めるだけ）。
      if (timeCutoff && timeCutoff.reached()) {
        outcome.timedOut = (outcome.timedOut || 0) + 1;
        skip(ev, key, 'cutoff', 'skippedCutoff');
        continue;
      }
      budget--;
      outcome.attempted++;

      let reextracted = null;
      try {
        reextracted = await recheckFromPrimarySource(ev, key, today);
      } catch (err) {
        console.warn(`[LLM再検査] ${key} ${ev.id}: ${err.message}`);
      }
      // 一次ソースを読めなかった → 何も変えず、従来の規則判定に委ねる
      if (!reextracted) continue;

      const { merged, changes } = mergeRecheck(ev, reextracted);
      if (changes.length === 0) continue;

      if (isPublishable(merged)) {
        list[i] = { ...merged, verifiedAt: new Date().toISOString() };
        outcome.corrected++;
        outcome.changes.push({
          id: ev.id, pref: key, source: ev.imageUrl || ev.url || '',
          reasons: verdict.reasons, changes,
        });
        console.log(`[LLM再検査] 修正 [${key}] ${changes.map(c => `${c.field}: ${c.from ?? 'null'} → ${c.to ?? 'null'}`).join(' / ')}`);
      } else {
        // 一次ソースに裏付けが無い＝公開してよい根拠が無い → 検疫へ
        list[i] = { ...ev, __llmUnverified: verdict.reasons.join(' / ') || '一次ソースで確認できませんでした' };
        outcome.unverified++;
        console.log(`[LLM再検査] 裏付けなし [${key}] ${ev.title}`);
      }
    }
  }

  console.log(`[LLM検査] ${outcome.checked} 件を検査 / 要再検査 ${outcome.flagged} 件`
    + ` → 再検査 ${outcome.attempted} 件（修正 ${outcome.corrected} / 裏付けなし ${outcome.unverified}）`
    + ` / 一次ソース無し ${outcome.noSource} 件 / 上限超過 ${outcome.overBudget} 件`
    + ` / 見送り: 対象外 ${outcome.skippedNotEligible} 件・APIなし ${outcome.skippedProviderUnavailable} 件・時間切れ ${outcome.skippedCutoff} 件`);
  return outcome;
}

async function writeOutput(data, timeCutoff = null) {
  // ディレクトリが無ければ作成
  const dir = path.dirname(OUTPUT_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  // 終了したイベントは「終了済み」として1週間（ENDED_KEEP_DAYS）残し、それ以前のみ削除。
  // フロント側でも同じ閾値で「終了済み」タグを付けて表示する。
  const { ENDED_KEEP_DAYS } = eventStatus;  // 画面側（src/hooks/useEvents.js）と共有
  const jstNow = new Date(Date.now() + 9 * 3600 * 1000);
  const today = jstNow.toISOString().slice(0, 10); // "YYYY-MM-DD"
  const cutoff = new Date(jstNow.getTime() - ENDED_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  let removedCount = 0;
  const quarantined = []; // 「疑わしい」タイトルで公開を保留したイベント（管理者レビュー用）

  // 前回の公開データ（この時点の OUTPUT_PATH はまだ上書き前）。一度だけ読み、
  // 前回値の保護・status の粘着・firstSeen・アーカイブ・差分レポートで共有する。
  let prevData = {};
  try { if (fs.existsSync(OUTPUT_PATH)) prevData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')); }
  catch (e) { console.warn('[前回データ] events.json の読み込みに失敗:', e.message); }
  // ★ ここが全イベントカードの最終整形・検証ゲート。各フィールドの書式・記述ルールの
  //    正準は CLAUDE.md「イベントカード記述ルール（正準仕様）」。実装は shared/titleQuality.cjs
  //    （+ 募集案内所は shared/officeTitle.cjs、カテゴリ/タグ/曜日は parsers/utils.js）。
  //    新経路を足すときも必ずこのゲート（titleQuality 適用後）を通すこと。
  // ── 先に全県の整形を済ませる（段2の検査は整形後の値に対して行う） ──
  for (const key of Object.keys(data)) {
    if (!Array.isArray(data[key])) continue;
    // チラシ照合済みの修正を適用 → 先頭・末尾のゴミと場所欄を整形してから検査
    data[key] = data[key].map(ev => {
      const fixed = applyVerifiedOverrides(ev);
      // place に住所が連結していれば address 側へ分離（会場名の表示を綺麗にし、
      // かつ address を埋めて天気ジオコーディングの精度を上げる）
      // 告知文の形のタイトル（「「○○(秋田市)」に自衛隊ブース出展します」）は、会場をタイトルから取り出して
      // 会場欄が空のときだけ入れる（秋田のカレンダーは会場欄が無い）
      const { title: cleanTitle, place: titlePlace } = cleanEventTitleWithPlace(fixed.title);
      const { place, address } = splitPlaceAddress(cleanPlaceText(fixed.place || titlePlace), fixed.address);
      return {
        ...fixed,
        title:    cleanTitle,
        place,
        address:  address || fixed.address || '',
        time:     cleanTimeText(fixed.time),
        deadline: cleanDeadlineText(fixed.deadline) || null,
        // http(s) 以外の URL は公開データに載せない（javascript: 等の混入防止）。
        // 個別のリンクが無いときは、イベントを読み取った取得元ページ（markSourcePage）を公式の掲載ページとする
        url:      safeUrl(fixed.url) || safeUrl(fixed.source_page),
        source_page: undefined, // 内部用（公開データに出さない）
        imageUrl: safeUrl(fixed.imageUrl) || undefined,
      };
    });
  }

  // ── 段2（検査）→ 段3（一次ソース再検査） ──────────────────────
  // タイトル欄にタイトルでない値が入っている／開催日が取れていないイベントだけを
  // チラシ実物で読み直す。差異は再抽出を採用し、裏付けが取れないものは公開しない。
  // cutoff を渡して、この後どのみち削除される過去イベントに予算を使わないようにする。
  const llmOutcome = await llmReviewEvents(data, today, cutoff, timeCutoff);

  // 今回のスクレイプで取れたイベントの ID（公開判定で外す前）。終了直後のイベントの引き継ぎ（1b）は
  // 「地本サイトから記事が消えた」ものだけを対象にし、取れたうえで外したもの（段3の裏付けなし・検疫・重複統合）は戻さない
  const scrapedIds = new Set();
  for (const key of Object.keys(data)) {
    if (Array.isArray(data[key])) for (const ev of data[key]) if (ev && ev.id) scrapedIds.add(ev.id);
  }

  // ── 公開判定（既存の規則 + 段3の結果） ─────────────────────────
  for (const key of Object.keys(data)) {
    if (!Array.isArray(data[key])) continue;
    const before = data[key].length;
    data[key] = data[key].filter(ev => {
      if (!ev.date) return false;
      if ((ev.endDate || ev.date) < cutoff) return false; // 終了から1週間を過ぎたものだけ削除
      // タイトルが「お知らせ」のみ等、内容のないゴミデータを除外
      if (!ev.title || /^お知らせ$/.test(ev.title.trim())) return false;
      // OCR残骸・申し込み案内・住所混入・中身なしスタブを除外（全経路の最終防御）
      if (isJunkOrStubTitle(ev.title)) return false;
      // 一次ソースの照合でイベントではない・重複と確定したもの（VERIFIED_OVERRIDES の drop）
      if (ev.__verifiedDrop) return false;
      // 過去年のイベントが現在年の日付で再登録されたもの（年ズレ）を除外
      if (isStaleDatedEvent(ev)) return false;
      // 段3で一次ソースの裏付けが取れなかったものは公開しない
      if (ev.__llmUnverified) { quarantined.push(ev); return false; }
      // 合格者発表・試験結果はイベントではない（既知の種類なので検疫せず落とす）
      if (isExamResultEvent(ev)) return false;
      // 非イベント文書（福利厚生・待遇資料、規約、放送音声 等）は公開せず検疫へ
      if (isNonEventDocument(ev)) { quarantined.push({ ...ev, __quarantineReason: '非イベント文書の疑い' }); return false; }
      // OCR 由来で2年以上先の日付（開催年の裏付けなし）は日付の誤読の疑いが強いので検疫へ
      if (suspiciousFutureDate(ev, today) === 'strong') { quarantined.push({ ...ev, __quarantineReason: 'OCR由来の不自然な未来日' }); return false; }
      // 検疫: 新種のゴミの可能性が高い「疑わしい」タイトルは公開せず隔離。
      // 正規イベントと確認できたら titleQuality の APPROVED_TITLES へ追加すると公開される。
      if (isSuspiciousTitle(ev.title)) { quarantined.push(ev); return false; }
      return true;
    });
    // 同一（日付×名称×場所）の重複を統合。場所違いの同名イベントは残る
    data[key] = dedupEvents(data[key]);
    // 「公式確認」スタブ（office_notice）は常時除外（2026-07-02 生成自体を廃止。
    // 偽の開催日を持つ疑似イベントのため、前回データ維持や旧コミットの定期実行から
    // 混入しても必ずここで落とす）
    data[key] = data[key].filter(e => e.source_type !== 'office_notice');
    removedCount += before - data[key].length;
    // 曜日をカレンダーデータで上書き
    data[key].forEach(ev => {
      if (ev.date)    ev.weekday    = calcWeekday(ev.date);
      if (ev.endDate) ev.endWeekday = calcWeekday(ev.endDate);
    });
  }
  if (removedCount > 0) console.log(`[フィルタ] 過去イベント ${removedCount} 件を削除`);

  // ── イベントIDの引き継ぎ ── shared/eventIdContinuity.cjs ─────────────────
  // 取得経路（-off-/-office-）やタイトルの読み方の違いで同じイベントの ID が変わると、個別ページの URL が変わり
  // 旧 URL が 404 になる（お気に入り・運営の上書き・閲覧数も切れる）。前回公開していた同じイベントと
  // 1対1で確かめられたときだけ前回の ID を使い続ける。前回値の保護・status・firstSeen が ID で前回を引くため、その前に行う
  {
    const idChanges = carryOverEventIds(prevData, data);
    if (idChanges.length) {
      console.log(`[ID] 前回と同じイベントの ID を ${idChanges.length} 件引き継ぎました（URL を変えない）`);
      for (const c of idChanges.slice(0, 40)) console.log(`  - [${c.pref}] ${c.date} ${c.title}: ${c.from} → ${c.to}`);
    }
  }

  // ── 前回値の保護（非退行）── shared/eventRegression.cjs ─────────────────
  // 原則: 取れなかった ≠ 公式が消した。整形・除外・検疫・重複統合の後、status 導出の前に行う
  // （引き継いだ締切から deadlineDate/status を再計算させるため）。
  const regressionReport = { carriedFields: [], prefAlerts: [] };
  {
    // (1) 未終了イベントが突然0件になった地本は前回の未終了イベントを引き継ぐ
    //     （2026-09-23 山梨: 公式に3件掲載があるのに 0 件で公開された）。
    //     前回分も現行の公開基準（不正タイトル・検疫・非イベント文書・年ズレ）を満たすものだけ。
    const isCountable = (ev) => isCountableEvent(ev) && !isStaleDatedEvent(ev) && (ev.endDate || ev.date || '') >= cutoff;
    const { carried, alerts } = eventRegression.carryOverVanishedPrefs(prevData, data, { today, isCountable });
    for (const [pref, evs] of Object.entries(carried)) {
      data[pref] = [...(data[pref] || []), ...evs];
      console.warn(`[非退行] ${pref}: 未終了イベントが ${evs.length} → 0 件になったため前回の ${evs.length} 件を維持します`);
    }
    regressionReport.prefAlerts = alerts;

    // (1b) 終わったばかりのイベントは、地本サイトから記事が消えても終了後 ENDED_KEEP_DAYS は「終了済み」として残す
    //      （2026-12-05: 長野・愛知・兵庫の 12/4 のイベントが翌朝には一覧から消え、お気に入りから開くと404だった）
    {
      const ended = eventRegression.carryOverRecentlyEnded(prevData, data, { today, cutoff, isCountable, excludeIds: scrapedIds });
      for (const [pref, evs] of Object.entries(ended.carried)) data[pref] = [...(data[pref] || []), ...evs];
      if (ended.count) console.log(`[終了済み] 地本サイトから消えた終了直後のイベント ${ended.count} 件を、終了後${ENDED_KEEP_DAYS}日まで残します`);
    }

    // (2) 同一イベントの重要項目（時間・会場・締切・年齢条件・座標 等）が今回だけ空になったら前回値を維持
    const prevIdx = eventRegression.buildEventIndex(prevData);
    for (const key of Object.keys(data)) {
      if (!Array.isArray(data[key])) continue;
      data[key] = data[key].map(ev => {
        // 座標（weatherLocation）はこの後のジオコーディングで付くため、ここでは戻さない（ジオコーディング後に判定）
        const r = eventRegression.mergeNonRegressiveEvent(prevIdx.get(ev.id), ev, { today, skipFields: ['weatherLocation'] });
        for (const c of r.carried) {
          regressionReport.carriedFields.push({ id: ev.id, pref: ev.pref, date: ev.date, title: ev.title, ...c });
        }
        return r.event;
      });
    }
    if (regressionReport.carriedFields.length) {
      console.warn(`[非退行] 抽出できなかった項目 ${regressionReport.carriedFields.length} 件を前回値で維持しました`);
      for (const c of regressionReport.carriedFields.slice(0, 40)) {
        console.warn(`  - [${c.pref}:${c.id}] ${c.field}: ${JSON.stringify(c.previous)} ← ${JSON.stringify(c.current)}（${c.action}）`);
      }
    }

  }

  // ── 検疫ファイルの書き出し（毎回、今回の疑わしい件で全置換） ──────────
  // ルール追加・APPROVED_TITLES 登録で解消した項目は次回から自動的に消える。
  // CI（scrape.yml）がこのファイルを読んで管理者へ ntfy 通知する。
  try {
    const qEvents = quarantined.map(e => ({
      id: e.id, pref: e.pref, date: e.date, endDate: e.endDate || '',
      title: e.title || '', place: e.place || '', url: e.url || '',
      source_type: e.source_type || '', quarantinedAt: today,
      // 段3で裏付けが取れなかった場合はその理由（規則による検疫のときは空）
      reason: e.__llmUnverified || e.__quarantineReason || '',
    }));
    appendQuarantineHistory(qEvents, today, data);
    fs.writeFileSync(QUARANTINE_PATH, JSON.stringify({ updatedAt: today, count: qEvents.length, events: qEvents }, null, 2), 'utf8');
    if (qEvents.length > 0) {
      console.log(`[検疫] 疑わしいタイトル ${qEvents.length} 件を公開保留にしました:`);
      qEvents.forEach(e => console.log(`  - [${e.pref}] ${e.date} ${e.title}`));
    }
  } catch (e) { console.warn('[検疫] 書き出しに失敗:', e.message); }

  // ── 段3の結果レポート（毎回全置換） ───────────────────────────
  // 「どのイベントを、どんな理由で、何から何へ自動修正したか」を残す。
  // 自動採用の根拠は一次ソースそのものなので、後から人が検証できる形にしておく。
  try {
    fs.writeFileSync(LLM_RECHECK_PATH, JSON.stringify({
      updatedAt: today,
      limit: LLM_RECHECK_LIMIT,
      summary: {
        checked:    llmOutcome.checked,
        flagged:    llmOutcome.flagged,
        attempted:  llmOutcome.attempted,
        corrected:  llmOutcome.corrected,
        unverified: llmOutcome.unverified,
        noSource:   llmOutcome.noSource,
        overBudget: llmOutcome.overBudget,
        // 見送り理由別（flagged − attempted と一致する。CI が整合を確認する）
        skippedNoSource:            llmOutcome.skippedNoSource,
        skippedNotEligible:         llmOutcome.skippedNotEligible,
        skippedProviderUnavailable: llmOutcome.skippedProviderUnavailable,
        skippedCutoff:              llmOutcome.skippedCutoff,
      },
      corrections: llmOutcome.changes,
      skipped: llmOutcome.skipped,
    }, null, 2), 'utf8');
  } catch (e) { console.warn('[LLM再検査] レポート書き出しに失敗:', e.message); }

  // ── 受付終了/中止の状態・締切日を付与（誤判定防止つき） ─────────────
  // タイトル・備考の文言と締切日から status(closed/cancelled)・deadlineDate を導出する。
  // published（通常）は状態フィールドを付けない＝後方互換＆データ量を抑える。
  // 前回 events.json の status を読み、cancelled/closed の粘着性を維持（文言消失で復活させない）。
  const prevStatusById = new Map();
  const prevStatusMetaById = new Map();   // 自動判定の根拠・確信度（前回状態を維持したときに引き継ぐ）
  // 初回掲載日（firstSeen）。構造化データ（JSON-LD）の offers.validFrom に使うため、
  // 一度付いた日付は前回 events.json から引き継いで変化させない。
  const prevFirstSeenById = new Map();
  for (const k of Object.keys(prevData)) {
    if (!Array.isArray(prevData[k])) continue;
    for (const e of prevData[k]) {
      if (!e || !e.id) continue;
      if (e.status) prevStatusById.set(e.id, e.status);
      if (e.statusEvidence || e.statusConfidence) prevStatusMetaById.set(e.id, { evidence: e.statusEvidence, confidence: e.statusConfidence, reason: e.statusReason });
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(e.firstSeen ?? ''))) prevFirstSeenById.set(e.id, e.firstSeen);
    }
  }

  let closedCount = 0, cancelledCount = 0, deadlineDateCount = 0, lowConfCount = 0;
  const statusSourceOf = (ev) => {
    const s = String(ev.source_type || '');
    if (s.startsWith('office_ocr')) return 'ocr';
    if (s === 'tokyo_calendar' || s === 'calendar') return 'calendar';
    if (s.startsWith('office')) return 'html';
    return 'html';
  };
  for (const key of Object.keys(data)) {
    if (!Array.isArray(data[key])) continue;
    for (const ev of data[key]) {
      // 初回掲載日: 既知なら維持、初出なら今日。以後この値は変わらない。
      ev.firstSeen = prevFirstSeenById.get(ev.id)
        || (/^\d{4}-\d{2}-\d{2}$/.test(String(ev.firstSeen ?? '')) ? ev.firstSeen : today);
      const text = [ev.title, ev.notes, ev.place].filter(Boolean).join('\n');
      const derived = eventStatus.deriveStatus({
        text, deadline: ev.deadline || '', eventDate: ev.date || '', endDate: ev.endDate || '', today,
      });
      // 機械判定可能な締切日（原文 deadline は保持）
      if (derived.deadlineDate) { ev.deadlineDate = derived.deadlineDate; deadlineDateCount++; }
      // 前回状態との統合（cancelled/closed は復活させない）
      // 前回の判定理由・根拠も渡す（誤判定だった受付終了を、規則を直した後まで引き継がないため）
      const prevMeta = prevStatusMetaById.get(ev.id) || {};
      const merged = eventStatus.mergeStatus(prevStatusById.get(ev.id) || '', derived,
        { prevReason: prevMeta.reason, prevEvidence: prevMeta.evidence });
      if (merged.status === 'closed' || merged.status === 'cancelled') {
        ev.status = merged.status;
        ev.statusReason = merged.statusReason || derived.statusReason || '';
        ev.statusSource = merged.sticky ? (prevStatusById.get(ev.id) ? 'previous' : statusSourceOf(ev)) : statusSourceOf(ev);
        ev.statusUpdatedAt = today;
        // 自動判定の確信度と根拠（本文の抜き出し）。運営画面で「なぜ中止扱いか」を確認し、
        // 誤りなら上書き（開催予定に戻す）で直せるようにする。前回状態の維持（sticky）は前回の根拠を残す
        const meta = merged.sticky ? (prevStatusMetaById.get(ev.id) || {}) : { evidence: derived.evidence, confidence: derived.confidence };
        if (meta.confidence) ev.statusConfidence = meta.confidence;
        if (meta.evidence) ev.statusEvidence = meta.evidence;
        if (merged.status === 'closed') closedCount++; else cancelledCount++;
        if (derived.confidence === 'low') lowConfCount++;
      }
    }
  }
  console.log(`[status] closed:${closedCount} cancelled:${cancelledCount} deadlineDate:${deadlineDateCount}${lowConfCount ? ` (低信頼:${lowConfCount})` : ''}`);

  // 全県横断でイベントIDの重複（ハッシュ衝突）を一意化（お気に入りの誤連動防止・CI品質ゲート対応）
  try {
    const { uniquifyIds } = require('../shared/dataQuality.cjs');
    const n = uniquifyIds(data);
    if (n > 0) console.log(`[ID] 重複IDを ${n} 件一意化しました`);
  } catch (e) { console.warn('[ID] 一意化に失敗:', e.message); }

  // 開催場所 → 緯度経度（天気予報用）。整形・重複統合後の最終 place/address を使う。
  // 結果は geocode-cache.json にキャッシュし、同一会場の再検索を避ける。失敗しても続行。
  try {
    await geocode.geocodeAll(data, today);
  } catch (e) {
    console.warn('[geocode] ジオコーディングに失敗しました:', e.message);
  }

  // ── 座標の非退行（ジオコーディング後）── ジオコーディングしても座標が付かなかった同一イベントに、
  //    会場・住所が前回と同じなら前回の座標を戻す（shared/eventRegression.cjs restoreLostLocation）
  {
    const prevIdx = eventRegression.buildEventIndex(prevData);
    let restored = 0;
    for (const key of Object.keys(data)) {
      if (!Array.isArray(data[key])) continue;
      data[key] = data[key].map(ev => {
        const r = eventRegression.restoreLostLocation(prevIdx.get(ev.id), ev, { today });
        for (const c of r.carried) {
          regressionReport.carriedFields.push({ id: ev.id, pref: ev.pref, date: ev.date, title: ev.title, ...c });
          restored++;
        }
        return r.event;
      });
    }
    if (restored) console.warn(`[非退行] ジオコーディングで座標が付かなかった ${restored} 件に前回の座標を戻しました`);
  }

  // 引き継ぎの長期化（stale）の追跡。同じ項目が連続して何回、いつから一次ソースで確認できていないかを残す。
  // 公開データは変えない（要確認として報告するだけ）。モック・リプレイでは状態を更新しない。
  regressionReport.staleCarries = updateFieldCarryState(regressionReport.carriedFields, today);

  // ── 過去イベントのアーカイブ（終了したイベントを恒久保存） ──────────
  // 候補は「前回 events.json の過去イベント」＋「今回の出力に残る終了済みイベント」。
  //   - 前回分: この時点で OUTPUT_PATH はまだ前回の内容（上書き前）。掲載元が終了直後に
  //     イベントを削除しても、前回ファイルに居た時点の姿で必ず退避される（取りこぼし防止）。
  //   - 今回分: status 導出後なので受付終了/中止も反映される。同一IDは今回分（後着）が優先。
  // upsert のため毎回実行しても冪等。失敗しても本処理（events.json 出力）は妨げない。
  try {
    const candidates = [];
    const isPastEv = (e) => e && e.id && e.date && (e.endDate || e.date) < today;
    for (const k of Object.keys(prevData)) {
      if (!Array.isArray(prevData[k])) continue;
      for (const e of prevData[k]) if (isPastEv(e)) candidates.push(e);
    }
    for (const k of Object.keys(data)) {
      if (!Array.isArray(data[k])) continue;
      for (const e of data[k]) if (isPastEv(e)) candidates.push(e);
    }
    archivePastEvents(candidates, today);
  } catch (e) { console.warn('[アーカイブ] 退避に失敗:', e.message); }

  // 内部専用のメタデータ（__fieldState 等）は公開データに出さない
  for (const k of Object.keys(data)) {
    if (Array.isArray(data[k])) data[k] = data[k].map(eventRegression.stripInternalFields);
  }

  writeRegressionReport(prevData, data, regressionReport, quarantined, today);

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[出力] ${OUTPUT_PATH}`);
  console.log(`  札幌:   ${(data.sapporo   ?? []).length} 件`);
  console.log(`  旭川:   ${(data.asahikawa ?? []).length} 件`);
  console.log(`  帯広:   ${(data.obihiro   ?? []).length} 件`);
  console.log(`  函館:   ${(data.hakodate  ?? []).length} 件`);
  console.log(`  宮城:   ${(data.miyagi    ?? []).length} 件`);
  console.log(`  青森:   ${(data.aomori   ?? []).length} 件`);
  console.log(`  岩手:   ${(data.iwate    ?? []).length} 件`);
  console.log(`  山形:   ${(data.yamagata  ?? []).length} 件`);
  console.log(`  福島:   ${(data.fukushima ?? []).length} 件`);
  console.log(`  秋田:   ${(data.akita     ?? []).length} 件`);
  console.log(`  神奈川: ${(data.kanagawa  ?? []).length} 件`);
  console.log(`  東京:   ${(data.tokyo     ?? []).length} 件`);
  console.log(`  埼玉:   ${(data.saitama   ?? []).length} 件`);
  console.log(`  群馬:   ${(data.gunma     ?? []).length} 件`);
  console.log(`  栃木:   ${(data.tochigi   ?? []).length} 件`);
  console.log(`  茨城:   ${(data.ibaraki   ?? []).length} 件`);
  console.log(`  千葉:   ${(data.chiba     ?? []).length} 件`);
  console.log(`  新潟:   ${(data.niigata   ?? []).length} 件`);
  console.log(`  富山:   ${(data.toyama    ?? []).length} 件`);
  console.log(`  石川:   ${(data.ishikawa  ?? []).length} 件`);
  console.log(`  福井:   ${(data.fukui     ?? []).length} 件`);
  console.log(`  山梨:   ${(data.yamanashi ?? []).length} 件`);
  console.log(`  長野:   ${(data.nagano    ?? []).length} 件`);
  console.log(`  岐阜:   ${(data.gifu      ?? []).length} 件`);
  console.log(`  静岡:   ${(data.shizuoka  ?? []).length} 件`);
  console.log(`  愛知:   ${(data.aichi     ?? []).length} 件`);
  console.log(`  三重:   ${(data.mie       ?? []).length} 件`);
  console.log(`  滋賀:   ${(data.shiga     ?? []).length} 件`);
  console.log(`  京都:   ${(data.kyoto     ?? []).length} 件`);
  console.log(`  大阪:   ${(data.osaka     ?? []).length} 件`);
  console.log(`  兵庫:   ${(data.hyogo     ?? []).length} 件`);
  console.log(`  奈良:   ${(data.nara      ?? []).length} 件`);
  console.log(`  和歌山: ${(data.wakayama  ?? []).length} 件`);
  console.log(`  愛媛:   ${(data.ehime     ?? []).length} 件`);
  console.log(`  香川:   ${(data.kagawa    ?? []).length} 件`);
  console.log(`  高知:   ${(data.kochi     ?? []).length} 件`);
  console.log(`  徳島:   ${(data.tokushima ?? []).length} 件`);
  console.log(`  鳥取:   ${(data.tottori   ?? []).length} 件`);
  console.log(`  島根:   ${(data.shimane   ?? []).length} 件`);
  console.log(`  岡山:   ${(data.okayama   ?? []).length} 件`);
  console.log(`  広島:   ${(data.hiroshima ?? []).length} 件`);
  console.log(`  山口:   ${(data.yamaguchi ?? []).length} 件`);
  console.log(`  福岡:   ${(data.fukuoka   ?? []).length} 件`);
  console.log(`  佐賀:   ${(data.saga      ?? []).length} 件`);
  console.log(`  長崎:   ${(data.nagasaki  ?? []).length} 件`);
  console.log(`  熊本:   ${(data.kumamoto  ?? []).length} 件`);
  console.log(`  大分:   ${(data.oita      ?? []).length} 件`);
  console.log(`  宮崎:   ${(data.miyazaki  ?? []).length} 件`);
  console.log(`  鹿児島: ${(data.kagoshima ?? []).length} 件`);
  console.log(`  沖縄:   ${(data.okinawa   ?? []).length} 件`);
  console.log(`  更新時刻: ${data.updatedAt}`);

  // AIクローラー向け静的 HTML を再生成
  try {
    const { execSync } = require('child_process');
    execSync('node ../scripts/generate-events-html.mjs', { cwd: __dirname, stdio: 'inherit' });
  } catch (e) {
    console.warn('[警告] events.html 生成に失敗しました:', e.message);
  }
}

/**
 * 前回値との比較レポートを書き出す（scraper/regression-report.json。CI のジョブサマリが読む）。
 * 「なぜ前回値を維持したか」「どの地本が0件化したか」「どの未終了イベントが消えたか」を後から追えるようにする。
 */
function writeRegressionReport(prevData, data, report, quarantined, today) {
  try {
    const quarantineIds = new Set(quarantined.map(e => e.id));
    const missing = eventRegression.analyzeMissingEvents(prevData, data, { today, quarantineIds, isCountable: isCountableEvent });
    const remaining = eventRegression.analyzeEventRegressions(prevData, data, { today }).fields;
    const nextIdx = eventRegression.buildEventIndex(data);
    const compared = [...eventRegression.buildEventIndex(prevData).keys()].filter(id => nextIdx.has(id)).length;
    const out = {
      updatedAt: today,
      summary: {
        compared,
        fieldRegressions: remaining.length,
        fieldsCarriedOver: report.carriedFields.length,
        missingEvents: missing.filter(m => m.reason === 'unexplained').length,
        prefCountAlerts: report.prefAlerts.length,
        staleCarries: (report.staleCarries || []).length,
      },
      fieldRegressions: [
        ...report.carriedFields,
        ...remaining.map(r => ({ ...r, action: r.protectable ? 'not_protected' : `accepted:${r.reason}` })),
      ],
      missingEvents: missing,
      prefCountAlerts: report.prefAlerts,
      // 一次ソースで長く確認できていない（連続して前回値を引き継いでいる）項目。公式側の変更の見落としに注意
      staleCarries: report.staleCarries || [],
    };
    fs.writeFileSync(REGRESSION_REPORT_PATH, JSON.stringify(out, null, 2), 'utf8');
    const unexplained = missing.filter(x => x.reason === 'unexplained');
    if (unexplained.length) {
      console.warn(`[非退行] 原因不明で消えた未終了イベント ${unexplained.length} 件:`);
      for (const m of unexplained.slice(0, 30)) {
        console.warn(`  - [${m.pref}:${m.id}] ${m.date} ${String(m.title || '').slice(0, 30)}（${m.source_type || '-'}）`);
      }
    }
  } catch (e) { console.warn('[非退行] レポートの書き出しに失敗:', e.message); }
}

/**
 * 引き継ぎの長期化を追跡する（data/field-carry-state.json を読み、今回の引き継ぎで更新して書き戻す）。
 * 判定は shared/eventRegression.cjs の updateCarryState。モック・リプレイでは読み取りだけで書き戻さない。
 * @returns {Array<{id, field, count, since}>} 連続 STALE_CARRY_RUNS 回以上引き継いでいる項目
 */
function updateFieldCarryState(carriedFields, today) {
  try {
    let prevState = {};
    try { if (fs.existsSync(FIELD_CARRY_STATE_PATH)) prevState = JSON.parse(fs.readFileSync(FIELD_CARRY_STATE_PATH, 'utf8')).fields || {}; }
    catch { /* 破損時は初期化 */ }
    const { state, stale } = eventRegression.updateCarryState(prevState, carriedFields, today);
    if (!process.argv.includes('--mock') && !process.argv.includes('--replay')) {
      fs.writeFileSync(FIELD_CARRY_STATE_PATH, JSON.stringify({ updatedAt: today, fields: state }, null, 2) + '\n', 'utf8');
    }
    if (stale.length) {
      console.warn(`[非退行] 一次ソースで ${eventRegression.STALE_CARRY_RUNS} 回以上続けて確認できず、前回値を使い続けている項目 ${stale.length} 件（公式側の変更に注意）:`);
      for (const x of stale.slice(0, 20)) console.warn(`  - [${x.id}] ${x.field}: ${x.count} 回連続（${x.since} から）`);
    }
    return stale;
  } catch (e) { console.warn('[非退行] 引き継ぎ状態の更新に失敗:', e.message); return []; }
}

/**
 * 検疫の履歴を追記する（data/events-quarantine-history.jsonl。1行1レコード・追記専用）。
 * 前回の検疫ファイルと比べ、新たに隔離したもの（quarantined）と、隔離が解けたもの（released）を記録する。
 * released には、解除後に公開されたか（published）を付ける。
 */
function appendQuarantineHistory(qEvents, today, data) {
  // モック・リプレイ実行（CI のスモークテスト・検証）は実運用の結果ではないので履歴に残さない
  if (process.argv.includes('--mock') || process.argv.includes('--replay')) return;
  try {
    const prevById = new Map();
    try {
      if (fs.existsSync(QUARANTINE_PATH)) {
        for (const e of (JSON.parse(fs.readFileSync(QUARANTINE_PATH, 'utf8')).events || [])) prevById.set(e.id, e);
      }
    } catch { /* 初回・破損時は全件を新規として扱う */ }
    const nowIds = new Set(qEvents.map(e => e.id));
    const published = eventRegression.buildEventIndex(data);
    const ts = new Date().toISOString();
    const rec = (e, action, extra = {}) => JSON.stringify({
      timestamp: ts, id: e.id, pref: e.pref, date: e.date, title: e.title || '', url: e.url || '',
      reason: e.reason || '', action, ...extra,
    });
    const lines = [
      ...qEvents.filter(e => !prevById.has(e.id)).map(e => rec(e, 'quarantined')),
      ...[...prevById.values()].filter(e => !nowIds.has(e.id)).map(e => rec(e, 'released', { published: published.has(e.id) })),
    ];
    if (lines.length) {
      fs.mkdirSync(path.dirname(QUARANTINE_HISTORY_PATH), { recursive: true });
      fs.appendFileSync(QUARANTINE_HISTORY_PATH, lines.join('\n') + '\n', 'utf8');
      console.log(`[検疫] 履歴に ${lines.length} 件を追記しました（${path.basename(QUARANTINE_HISTORY_PATH)}）`);
    }
  } catch (e) { console.warn('[検疫] 履歴の追記に失敗:', e.message); }
}

/**
 * 終了したイベント（候補=前回 events.json＋今回出力の過去イベント）を恒久アーカイブへ退避する。
 * - 保存先 data/events-archive.json（git コミット・**public/ の外**なので公開配信されない。
 *   運営「過去イベント」だけが /api/admin/past-events 経由で閲覧する）。
 * - id で upsert（再退避は最新で上書き＝毎回実行しても冪等）。
 * - 品質防御: 不正タイトル・office_notice スタブは持ち込まない。
 * - 保持: 既定は無期限（蓄積）。ARCHIVE_RETENTION_DAYS を設定した場合のみ日数で打ち切る。
 *   件数は ARCHIVE_MAX（暴走防止の安全弁）まで。
 * - 当時の掲載内容を復元できるよう、公開していた項目を一通り保存する（内部用項目は除く）。
 */
function archivePastEvents(candidates, today) {
  if (!Array.isArray(candidates) || candidates.length === 0) return;

  let archive = { updatedAt: '', events: [] };
  try {
    if (fs.existsSync(ARCHIVE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(ARCHIVE_PATH, 'utf8'));
      if (parsed && Array.isArray(parsed.events)) archive = parsed;
    }
  } catch (e) { console.warn('[アーカイブ] 既存読み込み失敗（新規作成）:', e.message); }

  // 保存する項目: 当時の掲載内容を後から完全に復元できるよう、公開していた項目をすべて残す
  // （2026-09 までは一覧表示に必要な最小限のみ。既存エントリは項目が欠けていても読める）。
  // 内部用（imageUrl・__*）は含めない。
  const pick = (e) => ({
    id: e.id, pref: e.pref, office: e.office || '',
    date: e.date, endDate: e.endDate || '', weekday: e.weekday || '',
    title: e.title || '', place: e.place || '', address: e.address || '', time: e.time || '',
    category: e.category || '', tag: e.tag || '', url: e.url || '',
    notes: e.notes ?? null, ageRequirement: e.ageRequirement ?? null,
    deadline: e.deadline ?? null, deadlineDate: e.deadlineDate ?? null,
    status: e.status || '', statusReason: e.statusReason || '', statusSource: e.statusSource || '',
    statusUpdatedAt: e.statusUpdatedAt || '',
    source_type: e.source_type || '', firstSeen: e.firstSeen || '',
    ...(e.weatherLocation ? { weatherLocation: e.weatherLocation } : {}),
    archivedAt: today,
  });

  // 以前に退避してしまった合格者発表・試験結果は過去ログからも外す（2026-10 に混入していた）
  const byId = new Map(archive.events.filter(e => !isExamResultEvent(e)).map(e => [e.id, e]));
  let added = 0;
  for (const e of candidates) {
    // 品質防御は shared/titleQuality の isArchivableEvent に一本化
    // （不正タイトル・office_notice スタブ・検疫対象＝疑わしいタイトルを過去ログへ持ち込まない）
    if (!isArchivableEvent(e)) continue;
    if (!byId.has(e.id)) added++;
    byId.set(e.id, pick(e)); // 再退避時は最新で上書き
  }

  // 保持: 既定は無期限（蓄積）。ARCHIVE_RETENTION_DAYS を設定したときだけ古いものを落とす。
  const eff = (e) => e.endDate || e.date || '';
  let events = [...byId.values()];
  if (ARCHIVE_RETENTION_DAYS > 0) {
    const minDate = new Date(Date.now() + 9 * 3600 * 1000 - ARCHIVE_RETENTION_DAYS * 86400000)
      .toISOString().slice(0, 10);
    events = events.filter(e => eff(e) >= minDate);
  }
  events.sort((a, b) => (eff(a) < eff(b) ? 1 : eff(a) > eff(b) ? -1 : 0)); // 新しい順
  if (events.length > ARCHIVE_MAX) events = events.slice(0, ARCHIVE_MAX);

  fs.writeFileSync(ARCHIVE_PATH, JSON.stringify({ updatedAt: today, events }, null, 2), 'utf8');
  console.log(`[アーカイブ] 過去イベント退避: 新規 ${added} 件 / 保持 ${events.length} 件 → ${ARCHIVE_PATH}`);
}

// ── 新規イベント検出 → Web Push 通知 ─────────────────────────
/**
 * 前回データと新データを比較し、新しく追加されたイベントがあれば
 * /api/notify に POST してプッシュ通知を送信する。
 *
 * 必要な環境変数:
 *   SITE_URL       – デプロイ先 URL (例: https://jsdf-events.vercel.app)
 *   NOTIFY_SECRET  – API 認証シークレット
 *
 * いずれかが未設定の場合は何もしない（ローカル開発時など）。
 */
async function notifyNewEvents(prevData, newData) {
  // 前回の全イベント ID セットを構築
  const prevIds = new Set();
  for (const key of Object.keys(prevData)) {
    if (!Array.isArray(prevData[key])) continue;
    for (const ev of prevData[key]) {
      if (ev.id) prevIds.add(ev.id);
    }
  }

  // 新規イベントを収集。判定は実際に書き出した公開データで行う（検疫・除外されたものを通知しない。
  // 通知から開く個別ページが 404 にならないように）
  try { newData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8')); } catch { /* 読めなければ渡された値 */ }
  const newEvents = [];
  for (const key of Object.keys(newData)) {
    if (!Array.isArray(newData[key])) continue;
    for (const ev of newData[key]) {
      if (ev.id && !prevIds.has(ev.id)) newEvents.push({ ...ev, pref: ev.pref || key });
    }
  }

  // ここでは送信せず、ペイロードをファイルへ書き出すだけにする。
  // 実送信は scrape.yml が commit → push → Vercel デプロイ → CDN 伝播待機の
  // 「後」に行う（デプロイ前に通知が届くと、タップ時に旧データが表示される
  // 問題の解消。Issue #16）。毎回全置換のため前回の残骸が誤送信されることはない。
  if (newEvents.length === 0) {
    fs.writeFileSync(PUSH_PAYLOAD_PATH, JSON.stringify({ count: 0 }), 'utf8');
    console.log('[Push] 新規イベントなし。ペイロードは空で書き出し');
    return;
  }
  const sample = newEvents.slice(0, 3);
  const payload = {
    count: newEvents.length,
    title: `自衛隊イベント情報 +${newEvents.length}件`,
    body:  sample.map(e => `・${e.title} (${e.date})`).join('\n')
         + (newEvents.length > 3 ? `\n他 ${newEvents.length - 3} 件…` : ''),
    // 新着が1件ならそのイベントの詳細へ直接開く（複数なら一覧）。ID は公開データと同じもの
    url:   newEvents.length === 1 && newEvents[0].id
      ? `/event/${encodeURIComponent(newEvents[0].id)}`
      : '/list',
    // 端末ごとの「地域・種目」の絞り込み用（/api/notify が当てはまる新着だけで通知文を作る）
    events: newEvents.slice(0, require('../shared/pushFilter.cjs').MAX_NEW_EVENTS).map(e => ({ id: e.id, pref: e.pref, category: e.category, title: e.title, date: e.date })),
    // 同じ回の通知を二度送らないための目印（公開データの更新時刻）
    batchId: `events-${String(newData.updatedAt || Date.now()).replace(/[^0-9]/g, '')}`,
  };
  fs.writeFileSync(PUSH_PAYLOAD_PATH, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`[Push] 新規イベント ${newEvents.length} 件のペイロードを書き出し（送信はデプロイ後に workflow が実施）`);
}


// ── エントリーポイント ────────────────────────────────────────
if (require.main === module) {
  main().catch(err => {
    console.error('[致命的エラー]', err);
    process.exit(1);
  });
}

module.exports = { assertParseHealthy, PARSER_FAILURE_DIR, extractOfficeHtmlEvents, extractOfficeCandidateAssets, extractKantoOfficeCandidateAssets, loadRecruitmentOfficePages, fetchPagePlaywright, createScraperContext, ocrFlyerFull, hasAnyOcrEngine, getOfficePageResponse: url => officePageResponses.get(normalizeUrl(url)) };
