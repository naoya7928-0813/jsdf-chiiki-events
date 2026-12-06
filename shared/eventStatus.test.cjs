'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const S = require('./eventStatus.cjs');

// ── 中止(cancelled)判定 ────────────────────────────────────────────
test('cancelled: 確定中止の文言', () => {
  for (const t of [
    '本イベントは中止となりました',
    '開催中止のお知らせ',
    '7月10日の開催を中止します',
    '中止のお知らせ',
    '本行事は中止いたします',
  ]) {
    assert.equal(S.detectCancelled(t).cancelled, true, t);
  }
});

test('cancelled: 条件付き注意書きは中止にしない（誤判定防止）', () => {
  for (const t of [
    '天候等により中止の場合があります',
    '中止または変更となる場合があります',
    '状況により中止する可能性があります',
    '荒天時中止',
    '中止の場合あり',
    '雨天中止',
    '荒天の場合は中止となる場合があります',
  ]) {
    const r = S.detectCancelled(t);
    assert.equal(r.cancelled, false, `should NOT cancel: ${t}`);
    assert.equal(r.conditionalOnly, true, `should be conditional: ${t}`);
  }
});

test('cancelled: 条件付き＋確定が混在なら確定を優先', () => {
  assert.equal(S.detectCancelled('荒天時中止。なお本イベントは中止となりました').cancelled, true);
});

// ── 受付終了/募集終了(closed)判定 ─────────────────────────────────
test('closed: 確定受付終了の文言', () => {
  for (const t of [
    '7月10日をもって受付を終了しました',
    '定員に達したため受付終了',
    '募集を終了しました',
    '申込みを締め切りました',
    '応募を締め切りました',
  ]) {
    assert.equal(S.detectClosedText(t).closed, true, t);
  }
});

test('closed: 当日の受付デスク終了「時刻」は closed にしない（実データ回帰）', () => {
  // 「時間：11:00〜16:00 (15:40受付終了)」= 当日受付時刻であって申込締切ではない
  assert.equal(S.detectClosedText('時間：11:00～16:00 (15:40受付終了) 内容：説明').closed, false);
  assert.equal(S.detectClosedText('受付終了 16:00').closed, false);
});

test('closed: 「受付終了の可能性有」等の条件付きは closed にしない（実データ回帰）', () => {
  assert.equal(S.detectClosedText('無料・予約優先（定員に達した場合、受付終了の可能性有）').closed, false);
  assert.equal(S.detectClosedText('混雑時は受付を終了する場合があります').closed, false);
});

test('closed: 受付継続中の文言は closed にしない（誤判定防止）', () => {
  for (const t of [
    '定員に達し次第締切',
    '締切予定',
    '応募締切を延長しました',
    '受付期間を延長します',
    '応募締切を7月10日から7月20日に延長しました',
  ]) {
    assert.equal(S.detectClosedText(t).closed, false, `should NOT close: ${t}`);
  }
});

// ── 締切日解決 ────────────────────────────────────────────────────
test('deadline: 明示年（令和/西暦）はその年を採用', () => {
  assert.equal(S.resolveDeadlineDate('令和8年7月2日(木)まで', '2026-07-10').date, '2026-07-02');
  assert.equal(S.resolveDeadlineDate('2026年7月10日', '2026-07-20').date, '2026-07-10');
});

test('deadline: 年なしは開催日から年を解決', () => {
  // 2026-07-20 開催、締切「7月10日」→ 2026-07-10
  assert.equal(S.resolveDeadlineDate('7月10日', '2026-07-20').date, '2026-07-10');
});

test('deadline: 年跨ぎ（12月締切→翌1月開催）', () => {
  // 2026-01-10 開催、締切「12月20日」→ 前年 2025-12-20
  assert.equal(S.resolveDeadlineDate('12月20日', '2026-01-10').date, '2025-12-20');
});

test('deadline: 曜日不整合は reliable=false', () => {
  // 2026-07-10 は金曜。「7月10日（月）」は不整合。
  const r = S.resolveDeadlineDate('7月10日（月）', '2026-07-20');
  assert.equal(r.date, '2026-07-10');
  assert.equal(r.reliable, false);
});

test('deadline: 曜日整合は reliable=true', () => {
  const r = S.resolveDeadlineDate('7月10日（金）', '2026-07-20'); // 2026-07-10 は金
  assert.equal(r.reliable, true);
});

test('deadline: なし/null/空 は date=null', () => {
  assert.equal(S.resolveDeadlineDate('なし', '2026-07-20').date, null);
  assert.equal(S.resolveDeadlineDate('null', '2026-07-20').date, null);
  assert.equal(S.resolveDeadlineDate('', '2026-07-20').date, null);
});

test('deadline: 年なしで開催日も無ければ現在年を機械付与しない', () => {
  assert.equal(S.resolveDeadlineDate('7月10日', '').date, null);
});

test('deadline: OCR由来の空白・改行・全角数字を許容', () => {
  assert.equal(S.resolveDeadlineDate('  ７月\n１０日（金）', '2026-07-20').date, '2026-07-10');
});

test('deadline: 存在しない日付は null', () => {
  assert.equal(S.resolveDeadlineDate('2月30日', '2026-03-01').date, null);
});

// ── deriveStatus 統合 ─────────────────────────────────────────────
const TODAY = '2026-07-15';

test('deriveStatus: 中止確定 → cancelled', () => {
  const r = S.deriveStatus({ text: '本イベントは中止となりました', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'cancelled');
  assert.equal(r.confidence, 'high');
});

test('deriveStatus: 条件付き中止のみ → published', () => {
  const r = S.deriveStatus({ text: '荒天時中止', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'published');
});

test('deriveStatus: 受付終了告知 → closed', () => {
  const r = S.deriveStatus({ text: '定員に達したため受付終了', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'closed');
});

test('deriveStatus: 締切日経過（信頼できる）→ closed', () => {
  // 締切 7月10日（金・整合）、today 7月15日 → 経過 → closed
  const r = S.deriveStatus({ text: '', deadline: '7月10日（金）', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'closed');
  assert.equal(r.statusReason, '締切日経過');
  assert.equal(r.deadlineDate, '2026-07-10');
});

test('deriveStatus: 締切前 → published', () => {
  const r = S.deriveStatus({ text: '', deadline: '7月20日（月）', eventDate: '2026-07-25', today: TODAY });
  assert.equal(r.status, 'published');
});

test('deriveStatus: 締切日の曜日不整合は自動closedにしない', () => {
  // 「7月10日（月）」は不整合 → reliable=false → 自動closedしない
  const r = S.deriveStatus({ text: '', deadline: '7月10日（月）', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'published');
});

test('deriveStatus: 定員に達し次第締切 は closed にしない', () => {
  const r = S.deriveStatus({ text: '定員に達し次第締切', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'published');
});

test('deriveStatus: 締切日が開催日より1年以上前（誤読/古い年）は自動closedしない', () => {
  // 令和6年(2024)締切だが開催2026 → 不自然 → published のまま
  const r = S.deriveStatus({ text: '', deadline: '令和6年7月15日（水）', eventDate: '2026-07-20', today: TODAY });
  assert.equal(r.status, 'published');
});

// ── mergeStatus（状態の粘着性） ───────────────────────────────────
test('mergeStatus: cancelled は published へ戻さない', () => {
  const r = S.mergeStatus('cancelled', { status: 'published', statusReason: '' });
  assert.equal(r.status, 'cancelled');
  assert.equal(r.sticky, true);
});

test('mergeStatus: closed → published は closed 維持、closed → cancelled は cancelled', () => {
  assert.equal(S.mergeStatus('closed', { status: 'published', statusReason: '' }).status, 'closed');
  assert.equal(S.mergeStatus('closed', { status: 'cancelled', statusReason: '中止告知' }).status, 'cancelled');
});

test('mergeStatus: published → closed は素直に反映', () => {
  assert.equal(S.mergeStatus('published', { status: 'closed', statusReason: '受付終了告知' }).status, 'closed');
});

test('STATUS_VALUES は published/closed/cancelled/postponed/draft のみ（postponed は運営登録専用）', () => {
  assert.deepEqual([...S.STATUS_VALUES].sort(), ['cancelled', 'closed', 'draft', 'postponed', 'published']);
  // 公開してよいのは draft 以外
  assert.deepEqual([...S.PUBLIC_STATUS_VALUES].sort(), ['cancelled', 'closed', 'postponed', 'published']);
  // 自動判定は延期を出さない（曖昧な文言で延期扱いにしない）
  assert.notEqual(S.deriveStatus({ text: '雨天の場合は延期となる場合があります', eventDate: '2099-01-01', today: '2098-12-01' }).status, 'postponed');
});


// ── 見出しバッジ形式の中止表記 ─────────────────────────────────
// 地本サイトはタイトル先頭に「【中止】」を付けて告知することが多い。
// 本文に「中止します」等が無いため、語句リストだけでは拾えず published のまま
// 公開されていた（中止バッジも出ず、利用者が会場へ行ってしまう恐れがあった）。
test('括弧付きの「中止」は確定中止として扱う', () => {
  const at = (text) => S.deriveStatus({
    text, deadline: '', eventDate: '2026-09-05', endDate: '', today: '2026-08-26',
  }).status;
  assert.strictEqual(at('【中止】護衛艦あきづき艦艇広報'), 'cancelled');
  assert.strictEqual(at('［中止］納涼祭'), 'cancelled');
  assert.strictEqual(at('(中止)体験航海'), 'cancelled');
  assert.strictEqual(at('（中止）音楽まつり'), 'cancelled');
  assert.strictEqual(at('【開催中止】音楽まつり'), 'cancelled');
});

test('条件付きの「中止」は確定中止にしない（誤判定防止は維持）', () => {
  const at = (text) => S.deriveStatus({
    text, deadline: '', eventDate: '2026-09-05', endDate: '', today: '2026-08-26',
  }).status;
  assert.notStrictEqual(at('藪塚まつり ※荒天中止'), 'cancelled');
  assert.notStrictEqual(at('納涼祭（荒天の場合中止）'), 'cancelled');
  assert.notStrictEqual(at('雨天の場合は中止となる場合があります'), 'cancelled');
  assert.notStrictEqual(at('立川駐屯地見学'), 'cancelled');
});

test('applicationState: 締切日が分かるものだけ。受付終了・中止・終了済み・締切切れは対象外', () => {
  const { applicationState } = require('./eventStatus.cjs');
  const T = '2026-11-23';
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-12-10' }, T), 'open');
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-11-30' }, T), 'soon');
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-11-23' }, T), 'soon');
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-11-22' }, T), null);
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-12-10', status: 'closed' }, T), null);
  assert.strictEqual(applicationState({ date: '2026-12-20', deadlineDate: '2026-12-10', status: 'cancelled' }, T), null);
  assert.strictEqual(applicationState({ date: '2026-12-20' }, T), null); // 締切不明は推測しない
});

// 2026-11-27: 愛知「公務員合同説明会」の「定員30名、定員になり次第受付終了」を受付終了と誤判定していた（予告であって終了ではない）
test('closed: 「〜になり次第受付終了」「なくなり次第終了」は予告なので受付終了にしない。確定の告知は従来どおり', () => {
  const st = (text) => S.deriveStatus({ text, today: '2026-11-27', eventDate: '2026-12-10' }).status;
  for (const t of ['定員30名、定員になり次第受付終了', '満席になり次第終了', 'チケットがなくなり次第終了', '定員に達し次第締切']) {
    assert.strictEqual(st(t), 'published', t);
  }
  for (const t of ['受付終了しました', '定員に達したため受付を終了しました', '申込を締め切りました']) {
    assert.strictEqual(st(t), 'closed', t);
  }
});

// 2026-11-27: 愛知「公務員合同説明会」(2027-02-13)。申込フォームは受付中なのに、誤判定の受付終了が前回状態の維持で残っていた
test('mergeStatus: 前回の受付終了の根拠を今の規則で判定し直して終了でなければ引き継がない（本当の終了・締切日経過は引き継ぐ）', () => {
  const misjudged = { prevReason: '受付終了告知', prevEvidence: '…同説明会 公安系公務員 定員30名、定員になり次第受付終了 田原文化会館201・202会議室' };
  assert.strictEqual(S.mergeStatus('closed', { status: 'published', statusReason: '' }, misjudged).status, 'published');
  assert.strictEqual(S.mergeStatus('closed', { status: 'published', statusReason: '' }, misjudged).sticky, false);
  // 本当の終了告知・締切日経過・根拠が残っていない古いデータは従来どおり引き継ぐ
  for (const prev of [
    { prevReason: '受付終了告知', prevEvidence: '…定員に達したため受付を終了しました' },
    { prevReason: '締切日経過', prevEvidence: '申込締切 2026-11-01' },
    { prevReason: '受付終了告知', prevEvidence: '' },
    {},
  ]) assert.strictEqual(S.mergeStatus('closed', { status: 'published', statusReason: '' }, prev).status, 'closed', JSON.stringify(prev));
  // 中止は根拠に関係なく引き継ぐ
  assert.strictEqual(S.mergeStatus('cancelled', { status: 'published' }, misjudged).status, 'cancelled');
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'scraper', 'index.js'), 'utf8');
  assert.match(src, /mergeStatus\(prevStatusById\.get\(ev\.id\) \|\| '', derived,\s*\{ prevReason: prevMeta\.reason, prevEvidence: prevMeta\.evidence \}\)/);
});

test('isNewlyListed: 初回掲載から3日以内・未終了だけを新着にする（2026-12-05）', () => {
  const { isNewlyListed, NEW_LISTING_DAYS } = require('./eventStatus.cjs');
  const today = '2026-12-05';
  assert.equal(NEW_LISTING_DAYS, 3);
  assert.equal(isNewlyListed({ firstSeen: '2026-12-05', date: '2026-12-20' }, today), true);
  assert.equal(isNewlyListed({ firstSeen: '2026-12-02', date: '2026-12-20' }, today), true);   // 3日前まで
  assert.equal(isNewlyListed({ firstSeen: '2026-12-01', date: '2026-12-20' }, today), false);  // 4日前
  assert.equal(isNewlyListed({ firstSeen: '2026-12-04T09:00:00+09:00', date: '2026-12-20' }, today), true);
  assert.equal(isNewlyListed({ firstSeen: '2026-12-04', date: '2026-12-03' }, today), false);  // 終了済み
  assert.equal(isNewlyListed({ firstSeen: '2026-12-04', date: '2026-12-03', endDate: '2026-12-06' }, today), true); // 開催中
  assert.equal(isNewlyListed({ firstSeen: '2026-12-04', date: '2026-12-20', status: 'cancelled' }, today), false);
  assert.equal(isNewlyListed({ date: '2026-12-20' }, today), false);                           // 初回掲載日が無ければ推測しない
  assert.equal(isNewlyListed({ firstSeen: '2026-12-09', date: '2026-12-20' }, today), false);  // 未来の初回掲載日は不正
  assert.equal(isNewlyListed(null, today), false);
});

test('isFinishedToday: 今日で終わり、書かれた終了時刻を過ぎたものだけ true（2026-12-06）', () => {
  const { isFinishedToday, endTimeMinutes } = require('./eventStatus.cjs');
  const at = (iso) => Date.parse(iso); // UTC。JST は +9 時間
  const ev = { date: '2026-12-06', time: '10:00～14:00' };
  assert.equal(isFinishedToday(ev, at('2026-12-06T04:59:00Z')), false); // 13:59 JST
  assert.equal(isFinishedToday(ev, at('2026-12-06T05:00:00Z')), true);  // 14:00 JST
  // 開始時刻だけ・終日・空は判断しない
  for (const time of ['10:00', '終日', '', null]) {
    assert.equal(isFinishedToday({ date: '2026-12-06', time }, at('2026-12-06T14:00:00Z')), false, String(time));
  }
  // 連日開催は最終日だけ
  assert.equal(isFinishedToday({ date: '2026-12-06', endDate: '2026-12-07', time: '10:00～14:00' }, at('2026-12-06T06:00:00Z')), false);
  assert.equal(isFinishedToday({ date: '2026-12-05', endDate: '2026-12-06', time: '10:00～14:00' }, at('2026-12-06T06:00:00Z')), true);
  // 明日のイベント・日をまたぐ書き方は false
  assert.equal(isFinishedToday({ date: '2026-12-07', time: '10:00～14:00' }, at('2026-12-06T14:00:00Z')), false);
  assert.equal(endTimeMinutes('18:00～02:00'), null);
  assert.equal(endTimeMinutes('9:30-16:45'), 16 * 60 + 45);
  // 複数の回はいちばん遅い終了時刻で判定する（兵庫 hy-20261206-ty1md）
  const multi = { date: '2026-12-06', time: '10:00～11:00 / 13:00～14:00 / 15:00～16:00 / 16:00～17:00' };
  assert.equal(endTimeMinutes(multi.time), 17 * 60);
  assert.equal(isFinishedToday(multi, at('2026-12-06T03:00:00Z')), false); // 12:00 JST
  assert.equal(isFinishedToday(multi, at('2026-12-06T08:00:00Z')), true);  // 17:00 JST
});
