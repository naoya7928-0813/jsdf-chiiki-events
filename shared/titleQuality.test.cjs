'use strict';

/**
 * titleQuality.cjs のテスト
 * 実行: node --test shared/*.test.cjs（npm test）
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyVerifiedOverrides, cleanEventTitle, cleanPlaceText, cleanTimeText, cleanDeadlineText,
  isJunkOrStubTitle, isSuspiciousTitle, isStaleDatedEvent, dedupEvents,
  safeUrl,
  toJapaneseKanji,
  hasForeignChinese,
} = require('./titleQuality.cjs');

test('applyVerifiedOverrides: チラシ照合済みの修正がURLで適用される', () => {
  // 新潟てんりゅう: タイトル・終了日・カテゴリ
  const a = applyVerifiedOverrides({
    date: '2026-07-18', title: 'てんゆう',
    url: 'https://www.mod.go.jp/pco/niigata/files/event/r8.7.18tenryu.pdf',
  });
  assert.equal(a.title, '訓練支援艦てんりゅう 一般公開');
  assert.equal(a.endDate, '2026-07-20');
  // 岩手: 部隊名のみ → 正式名
  const b = applyVerifiedOverrides({
    date: '2026-08-07', title: '海上自衛隊',
    url: 'https://www.mod.go.jp/pco/iwate/assets/img/event/until20260807/hachinohe.pdf',
  });
  assert.equal(b.title, '海上自衛隊八戸航空基地見学');
  // 岩手北上PDF: 日付で場所を出し分け
  const kita = 'https://www.mod.go.jp/pco/iwate/assets/img/event/until20260627/kitakami.pdf';
  assert.equal(applyVerifiedOverrides({ date: '2026-06-20', title: '公務員・合同説明会', url: kita }).place, 'なはんプラザ（花巻市）');
  assert.equal(applyVerifiedOverrides({ date: '2026-06-27', title: '公務員・合同説明会', url: kita }).place, '北上市生涯学習センター');
  // 無関係なURLは変更しない
  const c = applyVerifiedOverrides({ date: '2026-07-01', title: 'そのまま', url: 'https://example.com/x.pdf' });
  assert.equal(c.title, 'そのまま');
  // URL が無いイベント: pref+date+titleIncludes で適用（茨城 7/28 つくば市の会場誤記）
  const d = applyVerifiedOverrides({
    pref: 'ibaraki', date: '2026-07-28',
    title: 'つくば市公安系公務員 合同説明会 【参加団体】・警察・消防・海上保安庁・刑務所・少年院・入国警備官・自衛隊',
    place: '土浦市役所2F201会議室', url: '',
  });
  assert.equal(d.place, 'イオンモールつくば 3Fイオンホール');
  // 同名でも日付・地本が違えば適用しない
  const e = applyVerifiedOverrides({ pref: 'ibaraki', date: '2026-07-27', title: 'つくば市公安系公務員 合同説明会', place: 'X', url: '' });
  assert.equal(e.place, 'X');
});

test('applyVerifiedOverrides: 2026-07-17 監査分（帯広やはぎ/秋田すおう/熊本インターン）', () => {
  // 帯広: url無し → pref+date+titleIncludes で種別・終了日を補完
  const yah = applyVerifiedOverrides({ pref: 'obihiro', date: '2026-07-24', title: '護衛艦「やはぎ」', url: '' });
  assert.equal(yah.title, '護衛艦「やはぎ」一般公開');
  assert.equal(yah.endDate, '2026-07-26');
  assert.equal(yah.category, '艦艇公開');
  // 秋田すおう: OCR断片 → チラシ正式名＋終了日
  const suou = applyVerifiedOverrides({
    pref: 'akita', date: '2026-07-25', title: 'すおう in秋田港',
    url: 'https://www.mod.go.jp/pco/akita/file/result/20260725_26.pdf',
  });
  assert.equal(suou.title, '多用途支援艦すおう一般公開(秋田港)');
  assert.equal(suou.endDate, '2026-07-26');
  // 熊本: OCR誤読「現場の仕事体夏。」→ チラシ正式名（。付き長文junkルールに抵触しない形）
  const km = applyVerifiedOverrides({
    pref: 'kumamoto', date: '2026-08-24', title: '現場の仕事体夏。',
    url: 'https://www.mod.go.jp/pco/kumamoto/event/event/20260824_28_intern/img/20260824_28_intern.pdf',
  });
  assert.equal(km.endDate, '2026-08-28');
  assert.equal(isJunkOrStubTitle(cleanEventTitle(km.title)), false);
});

test('dedupEvents: 秋田すおう（iCal と チラシOCR）が名称包含で統合される', () => {
  const merged = dedupEvents([
    { id: 'a1', pref: 'akita', date: '2026-07-25', title: '［艦艇広報］多用途支援艦すおう一般公開(秋田港)', place: '' },
    // オーバーライド適用後の OCR 側（place・notes を持つ＝情報量スコアで勝つ）
    { id: 'a2', pref: 'akita', date: '2026-07-25', title: '多用途支援艦すおう一般公開(秋田港)',
      place: '中島埠頭2号岸壁', endDate: '2026-07-26', url: 'https://example.com/20260725_26.pdf',
      notes: '7/25 09:00～12:00・13:00～16:00／7/26 09:00～12:00（乗艦締切は各回30分前）' },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].place, '中島埠頭2号岸壁'); // 情報量の多い方が残る
});

test('cleanEventTitle: 全角英数を半角へ統一（表記ゆれ解消）', () => {
  assert.equal(cleanEventTitle('第５６回 ひがしね祭'), '第56回 ひがしね祭');
  assert.equal(cleanEventTitle('公安系公務員 合同説明会 ｉｎ 呉'), '公安系公務員 合同説明会 in 呉');
  assert.equal(cleanEventTitle('高田駐屯地サマーフレンドシップキャンペーン２０２６ｉｎパティオ'),
    '高田駐屯地サマーフレンドシップキャンペーン2026inパティオ');
  assert.equal(cleanEventTitle('２Daysインターンシップ'), '2Daysインターンシップ');
  // 記号・カナは触らない
  assert.equal(cleanEventTitle('夏だ！自衛官と一緒に楽しもう！'), '夏だ！自衛官と一緒に楽しもう！');
});

test('cleanEventTitle: 末尾の宣伝フレーズ連結を除去（帯広の表セル連結）', () => {
  assert.equal(cleanEventTitle('公務員合同説明会入場無料！！どなたでも参加できます！！'), '公務員合同説明会');
  assert.equal(cleanEventTitle('防災フェスタ 入場無料'), '防災フェスタ');
  // 名称の一部としての「無料」は誤爆しない（末尾連結のみ対象）
  assert.equal(cleanEventTitle('無料相談会'), '無料相談会');
});

test('isJunkOrStubTitle: 採用文書（募集要項/募集案内）・OCR簡体字を除外', () => {
  assert.equal(isJunkOrStubTitle('防衛省職員（任期付自衛官）募集要項'), true);
  assert.equal(isJunkOrStubTitle('任期付自衛官の募集要项'), true);   // 簡体字「项」
  assert.equal(isJunkOrStubTitle('防衛省職員（非常勤隊員）募集案内'), true);
  // イベント名は除外しない
  assert.equal(isJunkOrStubTitle('自衛官募集説明会'), false);
  assert.equal(isJunkOrStubTitle('自衛官採用説明会'), false);
});

test('isSuspiciousTitle: 会場名で終わるタイトルを検疫（イベント語があれば素通し）', () => {
  assert.equal(isSuspiciousTitle('イーストピアみやこ 2階 多目的ホール'), true);
  assert.equal(isSuspiciousTitle('中島埠頭'), true);
  // イベント語を含めば検疫しない
  assert.equal(isSuspiciousTitle('市民ホールまつり'), false);
  assert.equal(isSuspiciousTitle('文化センター 見学会'), false);
});

test('cleanEventTitle: 表の内訳（【参加団体】/【場所】）の連結を切り落とす', () => {
  assert.equal(
    cleanEventTitle('つくば市公安系公務員 合同説明会 【参加団体】・警察・消防・海上保安庁・刑務所・少年院・入国警備官・自衛隊'),
    'つくば市公安系公務員 合同説明会');
  assert.equal(cleanEventTitle('石岡市公安系公務員 合同説明会 【参加団体】・警察・消防・自衛隊'), '石岡市公安系公務員 合同説明会');
  assert.equal(cleanEventTitle('採用説明会【場所】土浦地域事務所'), '採用説明会');
  // 【参加団体】を含まない通常タイトルは不変
  assert.equal(cleanEventTitle('公務員合同説明会'), '公務員合同説明会');
});

test('isJunkOrStubTitle: 部隊名のみ・助詞終わりの断片を除外する', () => {
  const junk = ['海上自衛隊', '自衛隊仙台病院', '航空自衛隊秋田救難隊', '陸上自衛隊', '自衛隊', '最新の', '入隊式について、',
    '募集案内所イベント', 'イベント', '地域事務所イベント',
    // 2026-06-12 に検出した新パターン
    'ダウンロード',
    '主催:防衛省自衛隊愛知地方協力本部',
    '開催場所:海上自衛隧舞鹤基地（京都府舞鹤市）',
    '陸上自衛隊 オープンカウンター方式実施要領',
    '三自衛隊統一募集広報申込みリンク',
    '1 試験期日',
    'タイトル不明)',
    // 2026-06-13 に検出した新パターン
    '四国大学交流亏德島市寺島本町2丁目35-8',
    '一般曹候補生',
    '幹部候補生・幹部候補曹'];
  for (const t of junk) assert.equal(isJunkOrStubTitle(t), true, `junk扱いのはず: ${t}`);
  // イベント種別を含む正規タイトルは除外しない
  const valid = [
    '海上自衛隊八戸航空基地見学',
    '海上自衛隊佐世保音楽隊 定例演奏会＜佐賀公演＞',
    '自衛隊フリースペースイベント',
    '自衛隊女子会のご案内',
    '陸上自衛隊体験型説明会 in 陸上自衛隊信太山駐屯地',
  ];
  for (const t of valid) assert.equal(isJunkOrStubTitle(t), false, `正規のはず: ${t}`);
});

test('cleanPlaceText: 地本の部署名だけの会場欄は空にする', () => {
  assert.equal(cleanPlaceText('募集課'), '');
  assert.equal(cleanPlaceText('援護課'), '');
  assert.equal(cleanPlaceText('広報室'), '');
  assert.equal(cleanPlaceText('自衛隊東京地方協力本部 募集課'), '');
  assert.equal(cleanPlaceText('東京地本募集課'), '');
  // 会場名は残す
  assert.equal(cleanPlaceText('町田市役所3階会議室'), '町田市役所3階会議室');
  assert.equal(cleanPlaceText('盛岡合同庁舎５階共用会議室'), '盛岡合同庁舎５階共用会議室');
  assert.equal(cleanPlaceText('募集課前広場'), '募集課前広場');
});

test('cleanPlaceText: パイプ残骸の除去と事務所リストの排除', () => {
  assert.equal(cleanPlaceText('| 海上自衛隊八戸航空基地（青森県八戸市高館） |'), '海上自衛隊八戸航空基地（青森県八戸市高館）');
  assert.equal(cleanPlaceText('今金地域事務所・八雲地域事務所・江差地域事務所 ほか1拠点'), '');
  assert.equal(cleanPlaceText('敦賀地域事務所・敦賀出張所・越前地域事務所 ほか1拠点'), '');
  assert.equal(cleanPlaceText('金沢募集案内所・七尾出張所'), '');
  // 実会場はそのまま（事務所1つだけの会場名は正規）
  assert.equal(cleanPlaceText('横浜地域事務所'), '横浜地域事務所');
  assert.equal(cleanPlaceText('かが交流プラザさくら'), 'かが交流プラザさくら');
  assert.equal(cleanPlaceText(''), '');
});

test('cleanEventTitle: 先頭・末尾のゴミを整形する', () => {
  assert.equal(cleanEventTitle('# 海上自衛隊'), '海上自衛隊');
  assert.equal(cleanEventTitle('&自衛隊フリースペースイベント'), '自衛隊フリースペースイベント');
  assert.equal(cleanEventTitle('NEW6/14&7/11 自衛隊フリースペースイベント'), '自衛隊フリースペースイベント');
  assert.equal(cleanEventTitle('1オンライン説明会'), 'オンライン説明会');
  assert.equal(
    cleanEventTitle('自衛隊体験道東フェスタ航空自衛隊（CH-47J）ヘリコプター帯広上空パノラマフライト！！参加費 無料！！'),
    '自衛隊体験道東フェスタ航空自衛隊（CH-47J）ヘリコプター帯広上空パノラマフライト！！');
  // 見出し残骸・絵文字（2026-06-12 三重で検出）
  assert.equal(cleanEventTitle('イベント情報 NEW＼ 高等工科学校説明会🏫'), '高等工科学校説明会');
  // 案内所名のみ → 説明会イベントとして補完（京都）
  assert.equal(cleanEventTitle('京都募集案内所'), '自衛隊説明会（京都募集案内所）');
  assert.equal(cleanEventTitle('河原町募集案内所'), '自衛隊説明会（河原町募集案内所）');
  // 正規タイトルは変更しない
  assert.equal(cleanEventTitle('4機関合同就職説明会'), '4機関合同就職説明会');
  assert.equal(cleanEventTitle('第41回ファミリーコンサート'), '第41回ファミリーコンサート');
  assert.equal(cleanEventTitle('自衛隊説明会（ハローワーク伏見）'), '自衛隊説明会（ハローワーク伏見）');
});

test('cleanEventTitle: 更新バッジ接頭辞・会場連結・末尾断片を整形（2026-06-16 帯広で検出）', () => {
  // 「更新情報new」バッジ + 「！！ 会場名 ～」連結 + 末尾助詞断片をすべて除去
  assert.equal(
    cleanEventTitle('更新情報new 公務員合同説明会の！！ 帯広とかちプラザ１Ｆアトリウム ～'),
    '公務員合同説明会');
  // 更新バッジの各種表記
  assert.equal(cleanEventTitle('更新情報New 高等工科学校説明会'), '高等工科学校説明会');
  assert.equal(cleanEventTitle('新着情報 ヘリコプター体験搭乗'), 'ヘリコプター体験搭乗');
  // 末尾の波ダッシュ・助詞断片
  assert.equal(cleanEventTitle('自衛官募集説明会 ～'), '自衛官募集説明会');
  assert.equal(cleanEventTitle('採用説明会の'), '採用説明会');
  // 年号サフィックスや！！直後に空白の無い本文は切らない（誤爆防止）
  assert.equal(cleanEventTitle('自衛隊体験フェスタ!! 2026'), '自衛隊体験フェスタ!! 2026');
  // 末尾の宣伝フレーズ連結は 2026-07-17 から除去仕様（帯広の表セル連結）
  assert.equal(cleanEventTitle('公務員合同説明会入場無料！！どなたでも参加できます！！'),
    '公務員合同説明会');
});

test('cleanEventTitle: 複数イベントの連結は先頭イベントのみ残す（2026-06-16 広島で検出）', () => {
  // 全角英数は 2026-07-17 から半角へ統一（第１回→第1回）
  assert.equal(
    cleanEventTitle('第１回公安系公務員合同説明会in広島の 公安系公務員合同説明会inふくやまの 公安職公務員ガイダンスのご案内'),
    '第1回公安系公務員合同説明会in広島');
  // 単独イベント（イベント語1回）は連結扱いしない（※末尾「のご案内」は2026-07-02から除去仕様）
  assert.equal(cleanEventTitle('公務員合同説明会のご案内'), '公務員合同説明会');
});

test('isJunkOrStubTitle: 不正タイトルを検出する', () => {
  const junk = [
    '↑申し込みはこちら↑ 【お問合せ先】自衛隊京都地方協力本部 〒604-8482京',
    '自衛隊岩手地本イベント',
    '自衛隊岩手地本イベント（釜石）',
    '期及び定員',
    '時期及び定員',
    '入札公告のご案内 試験艦あすか一般公開（秋田港）予備自衛官訓練日程',
    '★詳細は以下チラシを参照願います。 ★1dayコースの定員はありませんが、 宿泊コースの定員は30名になります。 ★1d',
    'イベント参加無料 親子で学ぼう！防災マルシェ かが交流プラザさくら 本イベントに自衛隊ブースを出展・展示などを行います。',
    '1 R.22〜＃2 R.24',
  ];
  for (const t of junk) assert.equal(isJunkOrStubTitle(t), true, `junk扱いのはず: ${t}`);
});

test('isJunkOrStubTitle: 正規のイベント名は除外しない', () => {
  const valid = [
    '自衛官 就職・進学説明会',
    '公務員・合同説明会',
    'PREMIUM TOUR 2026',
    'てんゆう',
    '県民の日',
    '自衛隊を「知る」「感じる」',
    '名取市 警察・消防・自衛隊合同職業説明会',
    '2026サマーキャンプ参加募集の件',
  ];
  for (const t of valid) assert.equal(isJunkOrStubTitle(t), false, `正規のはず: ${t}`);
});

test('isStaleDatedEvent: 過去年イベントの年ズレ再登録を検出する', () => {
  assert.equal(isStaleDatedEvent({ date: '2026-10-12', title: '2024 ぎょぎょフェス', url: '' }), true);
  assert.equal(isStaleDatedEvent({ date: '2026-09-20', title: '佐世保地方隊オータムフェスタ2025', url: '' }), true);
  assert.equal(isStaleDatedEvent({
    date: '2026-10-26', title: '水辺の森ワイヤーフェス一般公開',
    url: 'https://www.mod.go.jp/pco/nagasaki/pdf/event/20241027_mama.pdf',
  }), true);
  // 同年・全角年は維持
  assert.equal(isStaleDatedEvent({ date: '2026-07-25', title: '自衛隊体験フェスタ!! 2026', url: '' }), false);
  assert.equal(isStaleDatedEvent({ date: '2026-06-14', title: 'サマーコンサート２０２６', url: '' }), false);
});

test('isStaleDatedEvent: 和暦の年ズレ（令和元年・R6スタンプ）を検出する', () => {
  // 令和元年(2019) をタイトルに含むのに 2026 で登録（江の島・掃海艇はつしま型）
  assert.equal(isStaleDatedEvent({ date: '2026-12-21', title: '令和元年「掃海艇はつしま」一般公開', url: '' }), true);
  // 平成31年(2019)
  assert.equal(isStaleDatedEvent({ date: '2026-05-10', title: '平成31年度 記念行事', url: '' }), true);
  // URL の和暦ファイル名スタンプ R6.9.23（令和6年=2024）（函館型）
  assert.equal(isStaleDatedEvent({
    date: '2026-09-23', title: 'はたらくのりものin函館 一般広報',
    url: 'https://www.mod.go.jp/pco/hakodate/img/R6.9.23hataraknorimono.pdf',
  }), true);
  assert.equal(isStaleDatedEvent({
    date: '2026-08-03', title: '掃海母艦うらが 艦艇広報',
    url: 'https://www.mod.go.jp/pco/hakodate/img/R6.8.3uragakantei.pdf',
  }), true);
  // 当年(令和8=2026)は維持。会計年度「令和8年度」も誤検出しない。
  assert.equal(isStaleDatedEvent({ date: '2026-06-15', title: '令和8年度 自衛官候補生募集', url: '' }), false);
  assert.equal(isStaleDatedEvent({ date: '2026-04-10', title: '令和8年度採用説明会', url: '' }), false);
  // 当年の R8 スタンプURLは維持
  assert.equal(isStaleDatedEvent({
    date: '2026-07-20', title: '護衛艦一般公開',
    url: 'https://www.mod.go.jp/pco/x/img/R8.7.20kantei.pdf',
  }), false);
});

test('dedupEvents: 同一イベントは統合し、場所違いの同名イベントは残す', () => {
  // 場所が片方空 → 統合（情報の多い方を残す）
  const a = dedupEvents([
    { date: '2026-08-17', title: 'PREMIUM TOUR 2026', place: '', time: '7:00出発' },
    { date: '2026-08-17', title: 'PREMIUM TOUR 2026', place: '敦賀地域事務所', time: '7:00出発' },
  ]);
  assert.equal(a.length, 1);
  assert.equal(a[0].place, '敦賀地域事務所');

  // 包含関係（名取の合同説明会の表記ゆれ） → 統合
  const b = dedupEvents([
    { date: '2026-06-28', title: '警察・消防・自衛隊合同職業説明会(名取）', place: '' },
    { date: '2026-06-28', title: '名取市 警察・消防・自衛隊合同職業説明会', place: '' },
  ]);
  assert.equal(b.length, 1);

  // 同名・同日でも場所が異なれば別イベントとして残す
  const c = dedupEvents([
    { date: '2026-06-20', title: '高等工科学校説明会', place: '平塚地域事務所', time: '10:00～12:00' },
    { date: '2026-06-20', title: '高等工科学校説明会', place: '相模原地域事務所', time: '10:00～11:00' },
  ]);
  assert.equal(c.length, 2);

  // 日付が違えば統合しない
  const d = dedupEvents([
    { date: '2026-10-12', title: '島原城大手門市', place: '' },
    { date: '2026-10-18', title: '島原城大手門市', place: '島原市役所大手広場' },
  ]);
  assert.equal(d.length, 2);

  // 軍種名の有無による表記ゆれ（大阪 6/27）→ 統合
  const e = dedupEvents([
    { date: '2026-06-27', title: '陸上自衛隊体験型説明会 in 陸上自衛隊信太山駐屯地', place: '' },
    { date: '2026-06-27', title: '体験型説明会 in 信太山駐屯地', place: '岸和田地域事務所' },
  ]);
  assert.equal(e.length, 1);

  // 学校名の省略による包含（岡山 7/5）→ 統合
  const f = dedupEvents([
    { date: '2026-07-05', title: '陸上自衛隊 高等工科学校 オンライン説明会', place: '' },
    { date: '2026-07-05', title: 'オンライン説明会', place: '' },
  ]);
  assert.equal(f.length, 1);
  assert.equal(f[0].title, '陸上自衛隊 高等工科学校 オンライン説明会');
});

// ── 2026-07-02 全件監査で検出した新パターン ─────────────────────────

test('cleanEventTitle: 画像キャプション「クリックで拡大します。）」の混入除去（新潟）', () => {
  assert.equal(cleanEventTitle('クリックで拡大します。） 自衛隊就職説明会'), '自衛隊就職説明会');
  assert.equal(cleanEventTitle('新発田駐屯地夏まつり （クリックで拡大します。）'), '新発田駐屯地夏まつり');
});

test('cleanEventTitle: 先頭の孤立閉じ括弧「艦艇広報】」「見学】」を除去（大阪）', () => {
  assert.equal(cleanEventTitle('艦艇広報】 海上自衛隊 阪神基地隊サマーフェスタ2026'), '海上自衛隊 阪神基地隊サマーフェスタ2026');
  assert.equal(cleanEventTitle('見学】夏休み特別企画第一弾 海上自衛隊 舞鶴基地'), '夏休み特別企画第一弾 海上自衛隊 舞鶴基地');
  // 正常な【…】付きタイトルは変更しない
  assert.equal(cleanEventTitle('【伊那市】自衛隊採用説明会'), '【伊那市】自衛隊採用説明会');
});

test('cleanEventTitle: 先頭の波ダッシュ断片を除去（山形）', () => {
  assert.equal(cleanEventTitle('～ YAMACHI BASE（ヤマチベース）'), 'YAMACHI BASE（ヤマチベース）');
});

test('cleanEventTitle: 先頭のバッジ語連なり＋末尾CTAを除去（石川）', () => {
  assert.equal(cleanEventTitle('イベント事前予約制無 料 公安系公務員合同職場見学会 ご応募はコチラ'),
    '公安系公務員合同職場見学会');
  // 「イベント」単独で始まる正常タイトルは変更しない（連なり2語以上のみ除去）
  assert.equal(cleanEventTitle('イベント盛りだくさんの夏まつり'), 'イベント盛りだくさんの夏まつり');
});

test('cleanEventTitle: 先頭連番＋文書件名「募集の件」を除去（福島）', () => {
  assert.equal(cleanEventTitle('2 2026サマーキャンプ(神町駐屯地)参加募集の件'), '2026サマーキャンプ(神町駐屯地)');
  assert.equal(cleanEventTitle('2026航空学生説明会募集の件'), '2026航空学生説明会');
  assert.equal(cleanEventTitle('2026秋季インターンシップ(市ヶ谷・入間)参加募集の件'), '2026秋季インターンシップ(市ヶ谷・入間)');
});

test('cleanEventTitle: 末尾「のお知らせ」「のご案内」を除去（旭川・広島）', () => {
  assert.equal(cleanEventTitle('艦艇広報 護衛艦「きりさめ」「あさぎり」一般公開のお知らせ'),
    '艦艇広報 護衛艦「きりさめ」「あさぎり」一般公開');
  assert.equal(cleanEventTitle('第１回公安系公務員合同説明会ｉｎ広島のお知らせ'), '第1回公安系公務員合同説明会in広島');
  assert.equal(cleanEventTitle('公安職公務員ガイダンスのご案内'), '公安職公務員ガイダンス');
});

test('cleanEventTitle: 閉じ括弧直後のファイル名残骸を除去・型番は残す（秋田）', () => {
  assert.equal(cleanEventTitle('多用途支援艦すおう一般公開（秋田港）-26[PDF'), '多用途支援艦すおう一般公開（秋田港）');
  assert.equal(cleanEventTitle('多用途支援艦ひうち一般公開（能代港）-5'), '多用途支援艦ひうち一般公開（能代港）');
  // 型番の「-90」等は閉じ括弧直後ではないため残す
  assert.equal(cleanEventTitle('体験搭乗 練習機TC－90'), '体験搭乗 練習機TC－90');
});

test('cleanEventTitle: 破損した日付範囲括弧「の （～31…）」を除去（岩手）', () => {
  assert.equal(cleanEventTitle('2026自衛隊サテライトブースの （～31キオクシアアイーナ）'), '2026自衛隊サテライトブース');
});

test('cleanEventTitle: カレンダー複数項目の連結を先頭項目に切り詰め（新潟）', () => {
  assert.equal(cleanEventTitle('公務員合同説明会 平日～令和７年度柏崎入隊激励会'), '公務員合同説明会');
});

test('isJunkOrStubTitle: 艦艇公開ページの表の行・ラベル行を除外（岩手）', () => {
  assert.equal(isJunkOrStubTitle('乗艦受付時刻'), true);
  assert.equal(isJunkOrStubTitle('最大発射速度:30発／分、最大射程約:5,600m'), true);
  assert.equal(isJunkOrStubTitle('宮古港上空を航過'), true);
  assert.equal(isJunkOrStubTitle('岩手地本公式'), true);
  assert.equal(isJunkOrStubTitle('内 容 職業概要説明・採用試験説明'), true);
  // 正常な艦艇イベントは通す
  assert.equal(isJunkOrStubTitle('海上自衛隊艦艇一般公開'), false);
});

test('isJunkOrStubTitle: 主催組織名のみ・調達文書・試験日程行を除外', () => {
  assert.equal(isJunkOrStubTitle('二戸地区広域行政事務組合消防本部'), true);
  assert.equal(isJunkOrStubTitle('分任契約担当官'), true);
  assert.equal(isJunkOrStubTitle('医科・歯科幹部 第1回採用試験 第2回採用試験'), true);
  assert.equal(isJunkOrStubTitle('技術曹 第1回採用試験 第2回採用試験 (海)'), true);
  // 消防含みでもイベント語があれば通す
  assert.equal(isJunkOrStubTitle('警察・消防・自衛隊合同職業説明会(名取）'), false);
});

test('isJunkOrStubTitle: 矛盾連結・学校名のみ・「から」終わりを除外', () => {
  assert.equal(isJunkOrStubTitle('見学】夏休み特別企画第二弾 航空自衛隊 阪神基地隊サマーフェスタ2026'), true);
  assert.equal(isJunkOrStubTitle('防衛医科大学校'), true);
  assert.equal(isJunkOrStubTitle('令和８年度 キャリア採用幹部（２回目）から'), true);
  // 種別付きの学校イベントは通す
  assert.equal(isJunkOrStubTitle('防衛大学校 Open Campus'), false);
  assert.equal(isJunkOrStubTitle('防衛医科大学校説明会'), false);
});

test('dedupEvents: ［艦艇広報］タグ・「部隊見学会」表記ゆれを統合（秋田・埼玉）', () => {
  // ［艦艇広報］全角角括弧タグの有無 → 統合
  const a = dedupEvents([
    { date: '2026-07-25', title: '［艦艇広報］多用途支援艦すおう一般公開(秋田港)', place: '' },
    { date: '2026-07-25', title: '多用途支援艦すおう一般公開（秋田港）', place: '秋田港' },
  ]);
  assert.equal(a.length, 1);
  // 「見学会」vs「部隊見学会」 → 統合
  const b = dedupEvents([
    { date: '2026-07-25', title: '陸上自衛隊松戸駐屯地見学会', place: '' },
    { date: '2026-07-25', title: '陸上自衛隊松戸駐屯地部隊見学会', place: '' },
  ]);
  assert.equal(b.length, 1);
});

test('dedupEvents: 同名・同日・同一チラシ(jpg/pdf版違い)は場所表記が違っても統合（新潟）', () => {
  const a = dedupEvents([
    { date: '2026-07-18', title: '公務員合同説明会', place: '柏崎市役所1F 多目的室', time: '13:00～16:00',
      url: 'https://www.mod.go.jp/pco/niigata/images/honbu/8.7.18kashiwazakisetumei.jpg' },
    { date: '2026-07-18', title: '公務員合同説明会', place: '柏崎地域事務所',
      url: 'https://www.mod.go.jp/pco/niigata/files/honbu/8.7.18kashiwazakisetumei.pdf' },
    // 別ソース・別会場の同名イベント（上越）は残す
    { date: '2026-07-18', title: '公務員合同説明会', place: '上越地域事務所',
      url: 'https://www.mod.go.jp/pco/niigata/HP/setumeikai.html' },
  ]);
  assert.equal(a.length, 2);
  // 情報量の多い方（実会場＋時間あり）が残る
  assert.ok(a.some(e => e.place === '柏崎市役所1F 多目的室'));
  assert.ok(a.some(e => e.place === '上越地域事務所'));
});

test('isJunkOrStubTitle: 旧「公式確認」スタブのタイトルを除外（2026-07-02 生成廃止）', () => {
  assert.equal(isJunkOrStubTitle('自衛隊山梨地方協力本部のイベント情報'), true);
  assert.equal(isJunkOrStubTitle('自衛隊岐阜地方協力本部のイベント情報'), true);
  assert.equal(isJunkOrStubTitle('自衛隊島根地方協力本部のイベント情報'), true);
  // 地方協力本部が主催として含まれるだけの正規イベント名は通す
  assert.equal(isJunkOrStubTitle('東京地方協力本部 説明会'), false);
  assert.equal(isJunkOrStubTitle('自衛隊山梨地方協力本部 夏まつり広報ブース'), false);
});

test('isJunkOrStubTitle: 採用試験の試験日そのものは除外・試験説明会は通す', () => {
  assert.equal(isJunkOrStubTitle('公安系公務員採用試験'), true);
  assert.equal(isJunkOrStubTitle('一般曹候補生採用試験'), true);
  assert.equal(isJunkOrStubTitle('自衛官採用試験説明会'), false);
  assert.equal(isJunkOrStubTitle('採用試験対策セミナー'), false);
});

test('cleanEventTitle: 「〜説明会同日」の切れ端を整形（香川）', () => {
  assert.equal(cleanEventTitle('4種説明会同日'), '4種説明会');
  // 「同日」を含む正規の文言は変えない
  assert.equal(cleanEventTitle('同日開催の説明会もあります'), '同日開催の説明会もあります');
});

test('cleanTimeText: 時分/午前午後/4桁/区切りを HH:MM～HH:MM に正規化', () => {
  assert.equal(cleanTimeText('14時から16時'), '14:00～16:00');
  assert.equal(cleanTimeText('10時00分～15時00分'), '10:00～15:00');
  assert.equal(cleanTimeText('午前9時～午後4時'), '09:00～16:00');
  assert.equal(cleanTimeText('1400〜1600'), '14:00～16:00');
  assert.equal(cleanTimeText('0900～1630'), '09:00～16:30');
  assert.equal(cleanTimeText('10:00-15:00'), '10:00～15:00');
  assert.equal(cleanTimeText('08:30~17:00'), '08:30～17:00');
  assert.equal(cleanTimeText('13時半～16時'), '13:30～16:00');
  // 午前/午後＋コロン形式・2部制（東京 2026-07 で実際に出た表記）
  assert.equal(cleanTimeText('午前10:30～11:30、午後13:30～14:30'), '10:30～11:30／13:30～14:30');
  assert.equal(cleanTimeText('10:00～12:00、14:00～16:00'), '10:00～12:00／14:00～16:00');
  // 先頭の開催日プレフィックス（date と重複）・括弧の全半角混在
  assert.equal(cleanTimeText('8/28(金）10:00～15:00'), '10:00～15:00');
  assert.equal(cleanTimeText('7/26（日）13:00～16:30'), '13:00～16:30');
  // 開始時刻のみ（末尾の～は落とす）
  assert.equal(cleanTimeText('9/2（水）10:00～'), '10:00');
  assert.equal(cleanTimeText('13:30～'), '13:30');
  // ①②枠・第N部ラベルは「／」区切りへ（番号の重複ミスにも頑健）
  assert.equal(cleanTimeText('①10:00～11:30 ②13:10～14:40 ②15:00～16:30'), '10:00～11:30／13:10～14:40／15:00～16:30');
  assert.equal(cleanTimeText('①13:00②15:00③17:00④19:00'), '13:00／15:00／17:00／19:00');
  assert.equal(cleanTimeText('第1部10:00～12:00 第2部13:00～15:00'), '10:00～12:00／13:00～15:00');
  assert.equal(cleanTimeText('第一部 09:30～12:00、第二部 13:30～16:00'), '09:30～12:00／13:30～16:00');
  assert.equal(cleanTimeText('第一部 10:00～12:00 第二部 14:00～16:00 第三部 17:00～19:00'), '10:00～12:00／14:00～16:00／17:00～19:00');
  // 受付/開場/※注記は除去
  assert.equal(cleanTimeText('18:00～19:45(開場17:00)'), '18:00～19:45');
  assert.equal(cleanTimeText('10:00～18:00 ※金曜日のみ12:00～'), '10:00～18:00');
  assert.equal(cleanTimeText('13時30分～16時30分…受付13時～'), '13:30～16:30');
  // ラベル/断片/null は空
  assert.equal(cleanTimeText('一般公開時間'), '');
  assert.equal(cleanTimeText('開'), '');
  assert.equal(cleanTimeText('null'), '');
  assert.equal(cleanTimeText(null), '');
  // 既に正準なものは維持
  assert.equal(cleanTimeText('10:00～12:00'), '10:00～12:00');
  assert.equal(cleanTimeText('終日'), '終日');
});

test('cleanDeadlineText: "null" は空・英語表記を日本語化・正規は維持', () => {
  assert.equal(cleanDeadlineText('null'), '');
  assert.equal(cleanDeadlineText(null), '');
  assert.equal(cleanDeadlineText('7/8 wed.'), '7月8日（水）');
  assert.equal(cleanDeadlineText('7月10日（金）'), '7月10日（金）');
  assert.equal(cleanDeadlineText('令和8年7月2日(木)まで'), '令和8年7月2日(木)まで');
});

test('cleanPlaceText: ジオコーダ住所サフィックス除去・活動羅列は空', () => {
  assert.equal(cleanPlaceText('メセナホール, 日本、〒382-0098 長野県須坂市墨坂南4丁目5−1'), 'メセナホール');
  assert.equal(cleanPlaceText('イオンモール松本 「風庭」エリア, 日本、〒390-8560 長野県松本市中央4丁目9−51'), 'イオンモール松本 「風庭」エリア');
  assert.equal(cleanPlaceText('・Ｆ－２戦闘機見学・救難隊の見学・体験喫食 等（食事代５１４円ご負担いただきます）'), '');
  assert.equal(cleanPlaceText('null'), '');
  // 会場語を含む正規の会場は維持
  assert.equal(cleanPlaceText('留萌港'), '留萌港');
  assert.equal(cleanPlaceText('かが交流プラザさくら'), 'かが交流プラザさくら');
});

// ── 検疫（isSuspiciousTitle）: 新種ゴミの公開保留（2026-07-03 岩手事故の再発防止） ──
// isSuspiciousTitle はファイル先頭でまとめて require 済み

test('isSuspiciousTitle: 表の行・ラベル・組織名・スペック・述語断片を検疫する', () => {
  const suspicious = [
    '乗艦受付時刻',                              // ラベル語終わり（岩手・実例）
    '最大発射速度:30発／分、最大射程約:5,600m',   // 装備スペック（岩手・実例）
    '宮古港上空を航過',                          // 述語断片（岩手・実例）
    '岩手地本公式',                              // 「公式」ラベル（岩手・実例）
    '二戸地区広域行政事務組合消防本部',           // 組織名のみ（岩手・実例）
    '集合場所までのアクセス',                    // ラベル語終わり（新種想定）
    '駐車場のご案内図',                          // 〃
    'participants 定員',                        // 〃
  ];
  for (const t of suspicious) assert.equal(isSuspiciousTitle(t), true, `検疫すべき: ${t}`);
});

test('isSuspiciousTitle: イベント語を含む・固有名の正規イベントは検疫しない', () => {
  const legit = [
    // イベント語あり
    '自衛隊職場体験（岩手駐屯地）', '海上自衛隊八戸航空基地見学', '公務員合同説明会',
    '第４１回ファミリーコンサート', '千歳のまちの航空祭', 'ヘリコプター体験搭乗',
    // イベント語なしの固有名イベント（誤検疫させない）
    '県民の日', 'つばめのチカラ', '新潟「セリカday」', 'ＹＡＭＡＣＨＩ ＢＡＳＥ ｉｎ酒田',
    '【駒ケ根市】KOMA夏', '群馬パーツショー', 'PREMIUM TOUR 2026', '自衛隊を「知る」「感じる」',
  ];
  for (const t of legit) assert.equal(isSuspiciousTitle(t), false, `公開すべき: ${t}`);
});

// ── splitPlaceAddress（会場名と住所の分離。フィードバック§1-2⑥） ──
const { splitPlaceAddress } = require('./titleQuality.cjs');

test('splitPlaceAddress: 会場＋住所を分離（都道府県/市区町村＋番地・括弧内）', () => {
  const cases = [
    ['陸上自衛隊幌別駐屯地 登別市緑町３丁目１番地', '陸上自衛隊幌別駐屯地', '登別市緑町３丁目１番地'],
    ['陸上自衛隊岩手駐屯地（岩手県滝沢市後268-433）', '陸上自衛隊岩手駐屯地', '岩手県滝沢市後268-433'],
    ['郡山労働福祉会館 郡山市虎丸町7番7号', '郡山労働福祉会館', '郡山市虎丸町7番7号'],
    ['自衛隊 神町駐屯地 山形県東根市神町南3-1-1', '自衛隊 神町駐屯地', '山形県東根市神町南3-1-1'],
    ['福島第二合同庁舎 １階会議室 (福島市花園町５番１７号)', '福島第二合同庁舎 １階会議室', '福島市花園町５番１７号'],
  ];
  for (const [inp, ep, ea] of cases) {
    const r = splitPlaceAddress(inp, '');
    assert.equal(r.place, ep, `place: ${inp}`);
    assert.equal(r.address, ea, `address: ${inp}`);
  }
});

test('splitPlaceAddress: 会場名のみは分離しない（誤分離防止）', () => {
  for (const t of ['平塚地域事務所', '留萌港', 'イオンモール松本 「風庭」エリア', '村山市民会館',
                   '熊本地方合同庁舎A棟', '高松サンポート合同庁舎アイホール', '京都募集案内所', '善通寺市民会館']) {
    const r = splitPlaceAddress(t, '');
    assert.equal(r.place, t, `維持: ${t}`);
    assert.equal(r.address, '', `address空: ${t}`);
  }
});

test('splitPlaceAddress: 既存 address は上書きしない・空入力は安全', () => {
  const r = splitPlaceAddress('郡山労働福祉会館 郡山市虎丸町7番7号', '正しい住所');
  assert.equal(r.place, '郡山労働福祉会館');
  assert.equal(r.address, '正しい住所'); // 既存優先
  assert.deepEqual(splitPlaceAddress('', ''), { place: '', address: '' });
  assert.deepEqual(splitPlaceAddress(null, null), { place: '', address: '' });
});


// ── URL スキームの検証（格納型XSS対策） ─────────────────────────
test('safeUrl: http/https だけを通す', () => {
  assert.strictEqual(safeUrl('https://www.mod.go.jp/pco/aomori/'), 'https://www.mod.go.jp/pco/aomori/');
  assert.strictEqual(safeUrl('http://example.jp/a.pdf'), 'http://example.jp/a.pdf');
});

test('safeUrl: スクリプト実行につながるスキームを落とす', () => {
  for (const bad of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'java\nscript:alert(1)',
    'java\tscript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ]) {
    assert.strictEqual(safeUrl(bad), '', `通してしまった: ${JSON.stringify(bad)}`);
  }
});

test('safeUrl: 空・非文字列は空文字', () => {
  assert.strictEqual(safeUrl(''), '');
  assert.strictEqual(safeUrl(null), '');
  assert.strictEqual(safeUrl(undefined), '');
  assert.strictEqual(safeUrl(123), '');
  assert.strictEqual(safeUrl({}), '');
});


// ── 簡体字（中国語）の扱い ───────────────────────────────────────
// 地本サイトは日本語だが、チラシOCRが日本語の漢字を簡体字として誤読することがある。
// 単純に弾くと正規のイベントごと消えるため、まず日本語へ直してから判定する。
test('toJapaneseKanji: 実際に化けた会場名を日本語へ直す', () => {
  assert.strictEqual(toJapaneseKanji('关山演习場（新妙高市）'), '関山演習場（新妙高市）');
  assert.strictEqual(toJapaneseKanji('门司港西海岸小頭1号岸壁'), '門司港西海岸小頭1号岸壁');
  assert.strictEqual(toJapaneseKanji('募集要项'), '募集要項');
  assert.strictEqual(toJapaneseKanji('海上自衛队舞鹤基地'), '海上自衛隊舞鶴基地');
});

test('toJapaneseKanji: 日本語はそのまま（誤変換しない）', () => {
  for (const s of ['千歳のまちの航空祭', '陸上自衛隊高等工科学校 説明会', '護衛艦「いずも」一般公開']) {
    assert.strictEqual(toJapaneseKanji(s), s);
  }
});

test('cleanEventTitle / cleanPlaceText が簡体字を日本語へ直す', () => {
  assert.strictEqual(cleanEventTitle('募集要项'), '募集要項');
  assert.strictEqual(cleanPlaceText('关山演习場（新妙高市）'), '関山演習場（新妙高市）');
});

test('日本語へ直せない中国語は不正として弾く', () => {
  assert.ok(hasForeignChinese('这是中国语的说明'));
  assert.ok(isJunkOrStubTitle('这是中国语的说明会'));
  assert.ok(isJunkOrStubTitle('四国大学交流亏'));   // 変換表に無いOCR残骸
});

test('日本語のイベント名は中国語判定に引っかからない', () => {
  for (const s of ['千歳のまちの航空祭', '関山演習場での訓練見学', '門司港 艦艇一般公開', '募集要項の説明会']) {
    assert.ok(!hasForeignChinese(s), s);
    assert.ok(!isJunkOrStubTitle(s), s);
  }
});

// ── 表記ゆれの正規化（2026-09-05 追加） ─────────────────────────
// 地本サイトとチラシOCRから来る文字は出どころがばらばらで、同じ内容でも
// 見た目が揃わない。カード上で不揃いに見えるものだけをならす。

const { normalizeJaText, SIMPLIFIED_TO_JP } = require('./titleQuality.cjs');

test('normalizeJaText: 半角カナを全角へ（濁点も正しく合成する）', () => {
  assert.strictEqual(normalizeJaText('｢はたらく車大集合｣'), '「はたらく車大集合」');
  assert.strictEqual(normalizeJaText('ﾊﾞｽ ｶﾞｲﾄﾞ ﾊﾟﾝ'), 'バス ガイド パン');
  assert.strictEqual(normalizeJaText('ｱｲｳ ｦﾝ'), 'アイウ ヲン');
});

test('normalizeJaText: 日本語以外の中点を「・」へ', () => {
  // ·(U+00B7) は欧文・中国語の区切りで、日本語の ・(U+30FB) とは別字
  assert.strictEqual(normalizeJaText('中高校生·大学'), '中高校生・大学');
  assert.strictEqual(normalizeJaText('陸•海•空'), '陸・海・空');
});

test('normalizeJaText: 全角の記号・英数字は変えない（出典の表記を壊さない）', () => {
  // 文字列全体に NFKC をかけると「（）」→「()」のように出典の表記まで変わる。
  // 半角カナの連なりだけに限定していることの確認。
  const s = '普通の日本語（全角）～ＡＢＣ１２３';
  assert.strictEqual(normalizeJaText(s), s);
});

test('cleanEventTitle / cleanPlaceText が表記ゆれをならす', () => {
  assert.strictEqual(
    cleanEventTitle('｢はたらく車大集合｣に自衛隊ブース出展します'),
    'はたらく車大集合（自衛隊ブース出展）', // 半角かぎ括弧も直したうえで、告知文をイベント名の形に
  );
  assert.strictEqual(cleanPlaceText('中高校生·大学'), '中高校生・大学');
});

test('簡体字の追加分が日本語へ直る（実データの取りこぼし）', () => {
  // 公開データに「专用八無料送迎。」（专＝専）が出ていた
  assert.strictEqual(toJapaneseKanji('专用'), '専用');
  assert.strictEqual(toJapaneseKanji('自卫队広报'), '自衛隊広報');
  assert.strictEqual(toJapaneseKanji('第1师团 指挥所'), '第1師団 指揮所');
  assert.strictEqual(toJapaneseKanji('横滨 岛根 泽'), '横浜 島根 沢');
});

test('変換表に日本語と同じ字を入れない（自己写像は無意味で誤解を招く）', () => {
  const self = Object.entries(SIMPLIFIED_TO_JP).filter(([k, v]) => k === v);
  assert.deepStrictEqual(self, [], `自己写像が残っている: ${self.map(([k]) => k).join(' ')}`);
});

test('変換表は日本語の常用字を壊さない（誤変換の再発防止）', () => {
  // 2026-08-27 に「潜・横・里・谷・条」を巻き込んで正規イベント67件を消した事故がある。
  // 日本語として普通に使う字が変換で変わっていないことを確認する。
  const jp = '潜横里谷条無個後広湾称独猪誉静続温泉画学来条件担当参加';
  assert.strictEqual(toJapaneseKanji(jp), jp);
});

test('isSuspiciousTitle: 句点で終わるタイトルは本文の断片として検疫する', () => {
  assert.equal(isSuspiciousTitle('専用八無料送迎。'), true);
  // イベント語があるものは素通し（誤検疫しない）
  assert.equal(isSuspiciousTitle('自衛隊音楽まつり'), false);
});

// ── 2026-09 データ品質事故の再発防止（CTA・規約・本文断片・非イベント文書・未来日） ──
{
  const Q = require('./titleQuality.cjs');

  test('TEST9: 誘導ボタンの文言（詳しくみる 等）の単独タイトルは不正', () => {
    for (const t of ['詳しくみる', '詳しく見る', '詳細を見る', '詳細はこちら', 'もっと見る', 'こちらから', '申込はこちら', 'お申し込みはこちら', '詳しくみる＞']) {
      assert.equal(Q.isJunkOrStubTitle(t), true, t);
    }
    // 文言を含むだけの正規タイトルは通す（アンカー付き）
    assert.equal(Q.isJunkOrStubTitle('詳しく見る自衛隊の仕事説明会'), false);
  });

  test('TEST10: サイトの規約・利用案内は不正（イベント語を含んでも公開しない）', () => {
    for (const t of ['自衛隊兵庫地方協力本部ホームページのコンテンツ利用について', '利用規約', 'サイトポリシー', 'プライバシーポリシー', '個人情報保護方針', '著作権について', 'リンクについて']) {
      assert.equal(Q.isJunkOrStubTitle(t), true, t);
    }
  });

  test('本文断片（受付時刻の注記）の単独タイトルは不正', () => {
    for (const t of ['（14:00受付終了）', '受付終了', '最終受付15:30', '(14:00受付終了)']) assert.equal(Q.isJunkOrStubTitle(t), true, t);
    assert.equal(Q.isJunkOrStubTitle('艦艇一般公開（受付終了後も見学可）'), false);
  });

  test('募集告知・採用案内冊子・OCR 崩れの募集種目名は不正', () => {
    for (const t of ['募集中 【一般曹候補生】募集', '【防衛大学校（一般）】募集', '今和8年度自衛官等探用案内', '令和8年度自衛官等採用案内', '医科・菌科韓部']) {
      assert.equal(Q.isJunkOrStubTitle(t), true, t);
    }
    assert.equal(Q.isJunkOrStubTitle('自衛官採用説明会'), false);
    assert.equal(Q.isJunkOrStubTitle('採用案内説明会'), false);
  });

  test('TEST11: 福利厚生・待遇の資料、放送音声、求人企業向け案内は非イベント文書', () => {
    assert.equal(Q.isNonEventDocument({ title: '陸海空自衛官', place: '調機の充足完了及び空調が整備されていない駐屯地',
      url: 'https://www.mod.go.jp/pco/niigata/files/top/fukurikousei-kaizen.pdf' }), true);
    assert.equal(Q.isNonEventDocument({ title: '第19回：放送「自衛官の生活環境や待遇について」',
      url: 'https://www.mod.go.jp/pco/hyogo/jimusyo/radio/20251017FMmikkixi.wav' }), true);
    assert.equal(Q.isNonEventDocument({ title: '第7回：放送「自衛官って休みあるん？あります！！」',
      url: 'https://www.mod.go.jp/pco/hyogo/jimusyo/radio/20241011FMmikkixi.wav' }), true);
    assert.equal(Q.isNonEventDocument({ title: '退職自衛官の求人をお考えの企業 様', url: 'https://example.jp/onegai.pdf' }), true);
    // 就職援護（退職自衛官の雇用に向けた企業向け）の活動報告は一般向けイベントではない（2026-11-23 函館）
    assert.equal(Q.isNonEventDocument({ title: '函館地本就職援護広報',
      url: 'https://www.mod.go.jp/pco/hakodate/news/img/R7syuusyokuengo20260216.pdf' }), true);
    assert.equal(Q.isNonEventDocument({ title: '広報', url: 'https://example.jp/img/R7syuusyokuengo20260216.pdf' }), true);
    assert.equal(Q.isNonEventDocument({ title: 'お知らせ', url: 'https://www.mod.go.jp/pco/hyogo/pdf/riyoukiyaku.pdf' }), true);
  });

  test('TEST12: 正規イベント（福利厚生説明会 等）は非イベント文書として誤除外しない', () => {
    assert.equal(Q.isNonEventDocument({ title: '福利厚生説明会', url: 'https://example.jp/fukurikousei.pdf' }), false);
    assert.equal(Q.isNonEventDocument({ title: '自衛官の待遇・給与説明会' }), false);
    assert.equal(Q.isNonEventDocument({ title: '駐屯地見学', notes: '給与や手当についてもご説明します' }), false);
  });

  test('正規タイトル（イベント語なしの固有名を含む）はどの判定でも除外しない', () => {
    for (const t of ['県民の日', 'つばめのチカラ', '100円商店街', 'トラックの日', '女子会イベント', '防災フェア']) {
      const ev = { title: t, date: '2026-10-10', url: 'https://www.mod.go.jp/pco/x/event.html', source_type: 'office_html' };
      assert.equal(Q.isJunkOrStubTitle(t), false, `junk: ${t}`);
      assert.equal(Q.isSuspiciousTitle(t), false, `suspicious: ${t}`);
      assert.equal(Q.isNonEventDocument(ev), false, `non-event: ${t}`);
      assert.equal(Q.isEligibleForStructuredEvent(ev, '2026-09-23'), true, `json-ld: ${t}`);
    }
  });

  test('TEST15: OCR 由来で開催年の裏付けが無い遠い未来日を検出する', () => {
    const ev = (date, extra = {}) => ({ title: '高等工科学校生徒説明会', date, source_type: 'office_ocr', url: 'https://example.jp/seminar.jpg', ...extra });
    assert.equal(Q.suspiciousFutureDate(ev('2028-10-01'), '2026-09-23'), 'strong');   // 2年以上先
    assert.equal(Q.suspiciousFutureDate(ev('2027-10-01'), '2026-09-23'), 'warn');     // 1年以上先
    assert.equal(Q.suspiciousFutureDate(ev('2027-03-01'), '2026-09-23'), null);       // 半年先は通常
    // ファイル名に開催年より前の年月（2026年6月）＝日付の誤読の裏付け（2026-09 愛知の実例）
    assert.equal(Q.suspiciousFutureDate(ev('2028-06-20', { url: 'https://www.mod.go.jp/pco/aichi/toyota/seminar/toyota_se202606_11.jpg' }), '2026-09-23'), 'strong');
    // 開催年の裏付け（タイトル・URL に 2028 / 令和10）があれば問題にしない
    assert.equal(Q.suspiciousFutureDate(ev('2028-10-01', { title: '2028年 航空祭' }), '2026-09-23'), null);
    assert.equal(Q.suspiciousFutureDate(ev('2028-10-01', { url: 'https://example.jp/R10_kokusai.pdf' }), '2026-09-23'), null);
    // HTML 由来（OCR ではない）は対象外
    assert.equal(Q.suspiciousFutureDate(ev('2028-10-01', { source_type: 'office_html' }), '2026-09-23'), null);
  });

  test('構造化データ（JSON-LD）対象: 不正・検疫・非イベント・不自然な未来日を除く', () => {
    const ok = { title: '駐屯地一般公開', date: '2026-10-10', url: 'https://example.jp/a.html' };
    assert.equal(Q.isEligibleForStructuredEvent(ok, '2026-09-23'), true);
    assert.equal(Q.isEligibleForStructuredEvent({ ...ok, title: '詳しくみる' }, '2026-09-23'), false);
    assert.equal(Q.isEligibleForStructuredEvent({ ...ok, title: '乗艦受付時刻' }, '2026-09-23'), false);
    assert.equal(Q.isEligibleForStructuredEvent({ ...ok, url: 'https://example.jp/radio.wav' }, '2026-09-23'), false);
    assert.equal(Q.isEligibleForStructuredEvent({ ...ok, date: '2029-01-01', source_type: 'office_ocr' }, '2026-09-23'), false);
  });
}

// ── 別経路で重複取得した同一イベントの判定（2026-09-23 山梨の重複・石川の取りこぼし） ──
{
  const Q = require('./titleQuality.cjs');
  const office = (title, place, date = '2026-09-26', label = place) =>
    ({ date, title, place, notes: `掲載元: ${label}`, source_type: 'office_html' });

  test('isLikelySameEvent: 案内所巡回の「広報活動 ふじざくらFC」@案内所名 と地本の「ふじざくらＦＣ」@実会場 は同一', () => {
    assert.equal(Q.isPlaceholderPlace(office('広報活動 ふじざくらFC', '巨摩募集案内所')), true);
    assert.equal(Q.isLikelySameEvent(
      { date: '2026-09-26', title: 'ふじざくらＦＣ', place: '小瀬スポーツ公園' },
      office('広報活動 ふじざくらFC', '巨摩募集案内所')), true);
    assert.equal(Q.isLikelySameEvent(
      { date: '2026-09-26', title: '富士急ハイランド防災フェス', place: '富士急ハイランド' },
      office('広報活動 富士急ハイランド防災フェス', '巨摩募集案内所')), true);
  });

  test('isLikelySameEvent: 同じ日でも会場が違う同名イベント（ハローワーク違いの職業説明会）は別', () => {
    assert.equal(Q.isLikelySameEvent(
      { date: '2026-10-27', title: '自衛隊職業説明会', place: 'ハローワーク西宮' },
      { date: '2026-10-27', title: '自衛隊職業説明会', place: 'ハローワーク尼崎', notes: '掲載元: 西宮地域事務所' }), false);
    assert.equal(Q.isLikelySameEvent(
      { date: '2026-10-27', title: '「自衛隊職業説明会」ハローワーク西宮' },
      { date: '2026-10-27', title: '「自衛隊職業説明会」ハローワーク尼崎' }), false);
  });

  test('isLikelySameEvent: 開催日が違う・短すぎるタイトル・別名のイベントは同一としない', () => {
    assert.equal(Q.isLikelySameEvent({ date: '2026-10-03', title: '防災フェスタ' }, { date: '2026-10-04', title: '防災フェスタ' }), false);
    assert.equal(Q.isLikelySameEvent({ date: '2026-10-03', title: '防災フェスタ' }, { date: '2026-10-03', title: '防災フェア' }), false);
    assert.equal(Q.isSameEventTitle('祭', '祭'), false);
    assert.equal(Q.isSameEventTitle('小松市どんどん祭り', '徳田まつり'), false);
  });
}

// ── 2026-10-13: OCR 稼働確認で見つかった本番の誤データ ──────────────
test('isJunkOrStubTitle: 番号付き一覧・様式の番号付き項目行を除外する', () => {
  // 新潟: 会場図の出店一覧が平坦化してタイトル化
  assert.equal(isJunkOrStubTitle('1 比角ラーメン・かけうどん（比角子ども育成応援団） 8 金魚すくい（（愛）TAMATATSU） 15 占い'), true);
  assert.equal(isJunkOrStubTitle('1 海上自衛隊 2 航空自衛隊'), true);
  // 東京: 受験案内PDFの「2 受付時間 07:30～08:20」
  assert.equal(isJunkOrStubTitle('2 受付時間 07:30～08:20'), true);
  // 番号で始まっても一覧でない正規タイトルは残す
  assert.equal(isJunkOrStubTitle('第48回比角コミュニティ祭 比角ストリートフェスティバル'), false);
  assert.equal(isJunkOrStubTitle('10月 自衛隊説明会'), false);
  assert.equal(isJunkOrStubTitle('3 自衛隊合同説明会'), false);
});

test('applyVerifiedOverrides: 新潟・柏崎（比角ストリートフェスティバル）をチラシ照合済みの値へ', () => {
  const ev = applyVerifiedOverrides({
    pref: 'niigata', date: '2026-10-18',
    title: '1 比角ラーメン・かけうどん（比角子ども育成応援団） 8 金魚すくい', place: '（9:00～15:30車両通行止め）歩行者優先',
    url: 'https://www.mod.go.jp/pco/niigata/files/event/r8.10.18kasiwazakimaturi2.pdf',
  });
  assert.equal(ev.title, '第48回比角コミュニティ祭 比角ストリートフェスティバル');
  assert.equal(ev.place, '比角ストリートフェスティバル会場');
  assert.equal(ev.time, '10:00～14:30');
  assert.equal(ev.category, '地域参加');
});

test('toJapaneseKanji: 中国語モデルの誤読に出ていた字を日本語へ直す', () => {
  assert.equal(toJapaneseKanji('役場北驻車場'), '役場北駐車場');
  assert.equal(toJapaneseKanji('宇都宫駐屯地'), '宇都宮駐屯地');
  assert.equal(toJapaneseKanji('小雨决行'), '小雨決行');
  assert.equal(toJapaneseKanji('活动・业务・宣传'), '活動・業務・宣伝');
});

// ── 2026-10-14 掲載中イベントの一次ソース照合で見つかった誤りの再発防止 ──
const { isNonEventDocument: isNonEventDocument14, isJunkOrStubTitle: isJunk14, applyVerifiedOverrides: applyOverrides14 } = require('./titleQuality.cjs');
test('照合: 予備自衛官補の招集教育訓練日程・隊員の募集告知はイベントにしない', () => {
  assert.equal(isNonEventDocument14({ title: '合和8年度予偏自衛官補招集教育訓日程' }), true);
  assert.equal(isNonEventDocument14({ title: '令和8年度予備自衛官補招集教育訓練日程' }), true);
  assert.equal(isJunk14('2等陸・海・空士（任期制自衛官）】募集'), true);
  assert.equal(isJunk14('一般曹候補生募集'), true);
  // 参加者募集のイベント・説明会は残す
  assert.equal(isJunk14('UH-1J体験搭乗 参加者募集'), false);
  assert.equal(isJunk14('自衛官候補生説明会'), false);
  assert.equal(isJunk14('航空学生 説明会'), false);
});

test('照合: 確定修正（チラシ実物で照合した値）が拡張子の変化・日付の誤りに関係なく当たる', () => {
  const r = (url, date, title = 'x') => applyOverrides14({ url, date, title });
  assert.equal(r('https://www.mod.go.jp/pco/niigata/images/event/r8.10.18kasiwazakimaturi2.jpg', '2026-10-18').title, '第48回比角コミュニティ祭 比角ストリートフェスティバル');
  const g = r('https://www.mod.go.jp/pco/gunma/sozai/event/20261017-18-2.jpg', '2026-10-31');
  assert.deepEqual([g.date, g.endDate, g.title], ['2026-10-17', '2026-10-18', '第28回百貨市（太田市立太田高等学校）']);
  assert.equal(r('https://www.mod.go.jp/pco/nagasaki/pdf/event/2026_takematu.pdf', '2027-03-29').date, '2026-03-29');
  assert.equal(r('https://www.mod.go.jp/pco/tokyo/nishitokyo/img/1019-1023_night.png', '2026-10-19').endDate, '2026-10-23');
  assert.equal(r('https://www.mod.go.jp/pco/toyama/content/04-event/images/2026ivento.pdf', '2026-11-18').date, '2026-12-13');
  // 前日祭（maturi.jpg）と本祭（maturi2.pdf）を取り違えない
  assert.equal(r('https://www.mod.go.jp/pco/niigata/images/event/r8.10.18kasiwazakimaturi.jpg', '2026-10-17').title, '第48回比角コミュニティ祭 前日祭');
  assert.equal(r('https://www.mod.go.jp/pco/niigata/images/event/r8.10.18kasiwazakimaturi2.jpg', '2026-10-18').title, '第48回比角コミュニティ祭 比角ストリートフェスティバル');
});

test('照合: サイト内リンクの文言（「自衛官募集ホームページ <自衛官募集X」）はイベントにしない', () => {
  assert.equal(isJunk14('自衛官募集ホームページ <自衛官募集X'), true);
  assert.equal(isJunk14('自衛隊ホームページ紹介イベント'), false);
});

// 2026-11-27: 東京「リーフレット」（2027-01-28）。採用案内PDF（saiyouanai2026.pdf）のリンク文言がイベント名になり、
// 表中の最終合格発表日がイベントの開催日として公開・Event 構造化データまで出ていた（一次ソースのPDFで確認）
test('非イベント: 資料の種類だけのタイトル・採用案内の資料は公開しない（イベント語があれば残す）', () => {
  const tq = require('./titleQuality.cjs');
  for (const t of ['リーフレット', 'パンフレット', 'チラシ', 'リーフレット（PDF）']) {
    assert.strictEqual(tq.isJunkOrStubTitle(t), true, t);
  }
  for (const t of ['チラシ配布活動', 'ポスター展', '自衛隊パンフレット展示会']) {
    assert.strictEqual(tq.isJunkOrStubTitle(t), false, t);
  }
  assert.strictEqual(tq.isNonEventDocument({ title: '令和8年度自衛官等', url: 'https://www.mod.go.jp/pco/tokyo/saiyou/saiyouanai2026.pdf' }), true);
  assert.strictEqual(tq.isNonEventDocument({ title: 'x', url: 'https://www.mod.go.jp/pco/x/saiyouannai_r8.pdf' }), true);
  // 正式タイトルにイベント語があれば救済（採用説明会のチラシ名がたまたま saiyouannai でも消さない）
  assert.strictEqual(tq.isNonEventDocument({ title: '採用説明会', url: 'https://www.mod.go.jp/pco/x/saiyouannai.pdf' }), false);
});

test('isSuspiciousTitle: OCR の文字化け（英字＋小さいカナ）と区画番号付きの会場行を検疫（2026-12-05）', () => {
  assert.equal(isSuspiciousTitle('列スマスキッズJェスク2026'), true);
  assert.equal(isSuspiciousTitle('ヤクルトグリーンアリーナ南側駐車場 3・1'), true);
  // 正規のタイトルは通す（英字＋普通のカナ・英字を含むイベント名・駐車場を含むイベント名）
  for (const ok of ['Tシャツ配布イベント', 'eスポーツ体験会', 'NAGASAKIしごとみらい博2026', 'クリスマスキッズフェスタ',
    'JASDF航空祭', '駐車場で車両展示（自衛隊車両の展示）', 'こどもシゴト博2026in長崎']) {
    assert.equal(isSuspiciousTitle(ok), false, ok);
  }
});

test('愛媛の一次ソース照合（2026-12-05）: 募集種目名だけのチラシ・催しの内容を並べた一覧はイベント名にしない', () => {
  // 受験案内（試験日・受付締切）と学資金貸与の受付期間のチラシ。チラシ実物で確認済み
  for (const t of ['高等工科学校生徒', '陸上自衛隊高等工科学校生徒', '自衛隊奨学生', '航空学生', '防衛医科大学校看護学科学生']) {
    assert.equal(isJunkOrStubTitle(t), true, t);
  }
  for (const ok of ['陸上自衛隊高等工科学校 12月学校見学会', '高等工科学校生徒による展示', '航空学生説明会', '自衛隊奨学生説明会']) {
    assert.equal(isJunkOrStubTitle(ok), false, ok);
  }
  for (const t of ['自衛隊コーナー tトラックの展示/ 自衛隊の制服試着体験/ デジタルサイネージ・パネル展示',
    '高等工科に興味のある方ならどなたでも参加出来ます！ ※申込は締切・事前予約制 学校紹介/ 施設見学/ 部活見学']) {
    assert.equal(isSuspiciousTitle(t), true, t);
  }
  // 日付の区切り・1つだけの「/」は数えない
  for (const ok of ['合同説明会 12/5・12/6', '「さがみ野ひばり祭」に参加（12/1）', '陸・海・空 自衛隊フェア 2026/12/6', '体験搭乗/見学会']) {
    assert.equal(isSuspiciousTitle(ok), false, ok);
  }
});

test('申込・料金の表示だけのタイトルは除外する（2026-12 鹿児島「《要事前予約」）', () => {
  const Q = require('./titleQuality.cjs');
  for (const t of ['《要事前予約', '〈要事前予約〉', '要予約', '事前申込制', '予約不要', '※事前予約制', '入場無料', '参加無料！', '申込受付中', '要申込']) {
    assert.equal(Q.isJunkOrStubTitle(t), true, t);
  }
  // イベント名に申込の語が付いているものは残す
  assert.equal(Q.isJunkOrStubTitle('北部方面隊 東北方面隊 東部方面隊 中部方面隊'), true);
  assert.equal(Q.isJunkOrStubTitle('中部方面隊 創隊記念行事'), false);
  for (const ok of ['要予約 駐屯地見学会', '事前予約制 体験搭乗', '入場無料の音楽まつり', '予約受付説明会']) {
    assert.equal(Q.isJunkOrStubTitle(ok), false, ok);
  }
});

test('案内所の一覧の行「イベント名 会場（市町村） 案内所名」はイベント名と会場に分ける（2026-12 栃木）', () => {
  const Q = require('./titleQuality.cjs');
  assert.deepEqual(Q.cleanEventTitleWithPlace('かぬまっこ にこにこフェスタ2026 鹿沼市情報センター（鹿沼市） 宇都宮募集案内所'),
    { title: 'かぬまっこ にこにこフェスタ2026', place: '鹿沼市情報センター（鹿沼市）' });
  assert.deepEqual(Q.cleanEventTitleWithPlace('広重商工まつり 那珂川町馬頭商店街（那珂川町） 大田原地域事務所'),
    { title: '広重商工まつり', place: '那珂川町馬頭商店街（那珂川町）' });
  // 「in 会場」の形や案内所名で終わらないものは触らない
  assert.equal(Q.cleanEventTitle('自衛隊説明会 in 宇都宮（宇都宮市） 宇都宮募集案内所'), '自衛隊説明会 in 宇都宮（宇都宮市） 宇都宮募集案内所');
  assert.equal(Q.cleanEventTitle('自衛隊説明会（宇都宮市）'), '自衛隊説明会（宇都宮市）');
});

test('会場名「イベント名」の形は会場を外す（2026-12 秋田のカレンダー）', () => {
  const Q = require('./titleQuality.cjs');
  assert.deepEqual(Q.cleanEventTitleWithPlace('［イベント］あきた芸術劇場ミルハス｢陸上自衛隊東北方面音楽隊演奏会2027in秋田｣'),
    { title: '陸上自衛隊東北方面音楽隊演奏会2027in秋田', place: 'あきた芸術劇場ミルハス' });
  // 前がイベント名・会場語でないものは分けない
  for (const ok of ['護衛艦「やはぎ」一般公開', '自衛隊フェスタ「ふれあい」', '音楽まつり「響」']) {
    assert.equal(Q.cleanEventTitle(ok), ok, ok);
  }
});

test('チケット・整理券の入手方法のお知らせはイベントにしない（2026-12 愛媛）', () => {
  const Q = require('./titleQuality.cjs');
  assert.equal(Q.isJunkOrStubTitle('“ふれあいコンサートin今治”チケット入手方法が変わりました！'), true);
  assert.equal(Q.isJunkOrStubTitle('整理券の配布方法について'), true);
  assert.equal(Q.isJunkOrStubTitle('自衛隊音楽隊ふれあいコンサートin今治'), false);
  assert.equal(Q.isJunkOrStubTitle('チケット配布 自衛隊音楽まつり'), false);
});

test('重複を統合するとき、残す側に無い開催時間などを補う（2026-12 栃木）', () => {
  const Q = require('./titleQuality.cjs');
  const out = Q.dedupEvents([
    { id: 'a', date: '2026-12-06', title: 'かぬまっこ にこにこフェスタ2026', place: '鹿沼市民情報センター', url: 'u' },
    { id: 'b', date: '2026-12-06', title: 'かぬまっこにこにこフェスタ', place: '鹿沼市民情報センター', time: '10:00～14:00' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].time, '10:00～14:00');
  // 残す側に値があれば書き換えない
  const out2 = Q.dedupEvents([
    { id: 'a', date: '2026-12-06', title: 'かぬまっこ にこにこフェスタ2026', place: 'X', time: '09:00～12:00' },
    { id: 'b', date: '2026-12-06', title: 'かぬまっこにこにこフェスタ', place: 'X', time: '10:00～14:00' },
  ]);
  assert.equal(out2[0].time, '09:00～12:00');
});

test('照合済みの修正: 栃木の広重商工まつり・かぬまっこにこにこフェスタ', () => {
  const Q = require('./titleQuality.cjs');
  const a = Q.applyVerifiedOverrides({ pref: 'tochigi', date: '2026-12-06', title: 'ウタウ☆カイジクダンッ!',
    url: 'https://www.mod.go.jp/pco/tochigi/doc/event/information/20261206_hiroshige_shoukoumatsuri.pdf' });
  assert.equal(a.title, '広重商工まつり');
  assert.equal(a.place, '那珂川町馬頭商店街');
  const b = Q.applyVerifiedOverrides({ pref: 'tochigi', date: '2026-12-06', title: 'かぬまっこ にこにこフェスタ2026', place: '鹿沼市情報センター（鹿沼市）' });
  assert.equal(b.place, '鹿沼市民情報センター');
});

test('2026-12-07 全件照合: 試験案内・募集告知・休業のお知らせは除外し、正規イベントは残す', () => {
  const Q = require('./titleQuality.cjs');
  for (const t of ['採用試験案内', '試験日程', '種目 試験日 受付期間', '航空要員', 'まだまだ間に合う！',
    '【自衛官候補生】募集', '一般曹候補生募集中', '来所が難しい方はオンラインでも対応可能です', '駐車場工事', '年末年始の休業のお知らせ']) {
    assert.equal(Q.isJunkOrStubTitle(t), true, t);
  }
  for (const t of ['採用試験説明会', '自衛官候補生募集説明会', '体験ツアー参加者募集', '公務員合同説明会', '防衛省自衛隊個別説明会']) {
    assert.equal(Q.isJunkOrStubTitle(t), false, t);
  }
});

test('2026-12-07 全件照合: 重なった語・会場名の二重を直す', () => {
  const Q = require('./titleQuality.cjs');
  assert.equal(Q.cleanEventTitle('公務員合同合同説明会'), '公務員合同説明会');
  assert.equal(Q.cleanPlaceText('ソレイユさがみソレイユさがみ'), 'ソレイユさがみ');
  // 正しく繰り返す地名は短いので触らない
  assert.equal(Q.cleanPlaceText('ハローワーク横須賀'), 'ハローワーク横須賀');
});

test('照合済みの削除指定（drop）は __verifiedDrop の印を付ける', () => {
  const Q = require('./titleQuality.cjs');
  const a = Q.applyVerifiedOverrides({ pref: 'fukuoka', date: '2027-01-10', title: '試験',
    url: 'https://www.mod.go.jp/pco/fukuoka/recruit/results/x.pdf' });
  assert.equal(a.__verifiedDrop, true);
  const b = Q.applyVerifiedOverrides({ pref: 'fukuoka', date: '2027-01-10', title: '説明会', url: 'https://www.mod.go.jp/pco/fukuoka/event/a.html' });
  assert.equal(b.__verifiedDrop, undefined);
});

test('照合済みの修正: 茨城の陸自見学ツアーは直した名前のほうを残す・岩手 2/7 の北上には花巻の修正を当てない', () => {
  const Q = require('./titleQuality.cjs');
  const fixed = Q.applyVerifiedOverrides({ pref: 'ibaraki', date: '2027-01-08', title: '陸自見学ツター 空挺降下訓練始め（予行）' });
  assert.equal(fixed.title, '陸自見学ツアー（空挺降下訓練始め予行）');
  assert.equal(fixed.__verifiedDrop, undefined);
  // 次の回は直した名前が前回データとして来る。これを落とさない
  assert.equal(Q.applyVerifiedOverrides({ ...fixed }).__verifiedDrop, undefined);
  assert.equal(Q.applyVerifiedOverrides({ pref: 'ibaraki', date: '2027-01-08', title: '陸自見学ツアー' }).__verifiedDrop, true);
  const kitakami = Q.applyVerifiedOverrides({ pref: 'iwate', date: '2027-02-07', title: '公務員合同説明会', place: '北上市生涯学習センター',
    url: 'https://www.mod.go.jp/pco/iwate/assets/img/event/until20270207/hanakita.jpg' });
  assert.equal(kitakami.date, '2027-02-07');
  assert.equal(kitakami.place, '北上市生涯学習センター');
});
