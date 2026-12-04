'use strict';

const { fixMisreadings } = require('./termDictionary.cjs');
const { isProcurementSource } = require('./procurement.cjs');
const { isExamResultEvent } = require('./examResult.cjs');

/**
 * イベント名の品質管理モジュール（スクレイパー/チェックスクリプト共通）
 *
 * ★ カード記述ルールの正準は CLAUDE.md「イベントカード記述ルール（正準仕様）」。
 *    このモジュールはそのうち「タイトル整形・不正除外・年ズレ・重複・場所整形」を実装する。
 *
 * タイトルは複数経路で生成される（HTMLパーサー直接抽出 / OCR /
 * 事務所巡回 / 前回データ維持）ため、個別経路ではなく
 * 最終出力(writeOutput)とQAスクリプトの両方からこのモジュールを使い、
 * 経路に依存しない防御とする。新種の不正パターンはここに追加すること
 * （追加時は CLAUDE.md の該当節とテスト titleQuality.test.cjs も更新する）。
 */

// ── 簡体字（中国語）→ 日本語（新字体）への変換 ──────────────────
//
// 地本サイトは日本語だが、チラシOCRが日本語の漢字を簡体字として誤読することがある。
// 実例: 「关山演习場」（正: 関山演習場）「门司港…」（正: 門司港）「募集要项」（正: 要項）。
// 単純に弾くと正規のイベントごと消えるため、**まず日本語へ直し**、
// それでも直せない中国語が残っている場合だけ不正として扱う。
//
// ここに載せるのは「日本語では使わない簡体字」だけ。日本語にも存在する字
// （无・个・后・広 など）は入れない。誤変換を招くため。
const SIMPLIFIED_TO_JP = {
  // 地本サイト・チラシで実際に化けたもの
  关: '関', 习: '習', 队: '隊', 乐: '楽', 贝: '貝', 实: '実', 团: '団',
  济: '済', 纪: '紀', 记: '記', 书: '書', 译: '訳', 录: '録', 场: '場',
  鹤: '鶴', 舰: '艦', 护: '護', 项: '項',
  // 門・問・間・開・閉 まわり
  门: '門', 问: '問', 间: '間', 开: '開', 闭: '閉', 闲: '閑', 闻: '聞', 阅: '閲',
  // こざとへん
  阳: '陽', 阴: '陰', 阵: '陣', 阶: '階', 际: '際', 陆: '陸', 险: '険', 隐: '隠', 难: '難',
  // ごんべん
  计: '計', 认: '認', 讨: '討', 让: '譲', 训: '訓', 议: '議', 讲: '講', 许: '許',
  论: '論', 设: '設', 访: '訪', 证: '証', 评: '評', 识: '識', 诉: '訴', 词: '詞',
  试: '試', 诗: '詩', 话: '話', 详: '詳', 语: '語', 误: '誤', 请: '請', 读: '読',
  课: '課', 调: '調', 谈: '談', 谢: '謝', 说: '説', 该: '該',
  // いとへん
  级: '級', 经: '経', 给: '給', 结: '結', 线: '線', 练: '練', 织: '織', 统: '統',
  组: '組', 细: '細', 终: '終', 编: '編', 绿: '緑', 红: '紅', 约: '約', 纸: '紙',
  绍: '紹', 绘: '絵', 绝: '絶', 继: '継', 绩: '績', 绪: '緒', 维: '維',
  缓: '緩', 缩: '縮', 纯: '純', 纲: '綱', 纳: '納', 纵: '縦', 纹: '紋', 纬: '緯',
  // かねへん
  针: '針', 钟: '鐘', 钢: '鋼', 钱: '銭', 铁: '鉄', 银: '銀', 锁: '鎖', 错: '錯',
  键: '鍵', 镇: '鎮', 铃: '鈴', 链: '鎖', 锅: '鍋',
  // しんにょう
  边: '辺', 达: '達', 运: '運', 远: '遠', 违: '違', 连: '連', 适: '適', 选: '選',
  过: '過', 进: '進', 还: '還', 迟: '遅', 递: '逓', 遗: '遺',
  // かい（財貨）
  负: '負', 财: '財', 责: '責', 败: '敗', 货: '貨', 质: '質', 购: '購', 费: '費',
  贺: '賀', 资: '資', 贤: '賢', 贯: '貫', 贴: '貼', 赞: '賛', 贫: '貧',
  // くるまへん
  车: '車', 转: '転', 轮: '輪', 软: '軟', 轻: '軽', 载: '載', 输: '輸',
  // おおがい
  顶: '頂', 顺: '順', 须: '須', 预: '予', 领: '領', 频: '頻', 题: '題', 颜: '顔',
  // 見・観まわり
  见: '見', 现: '現', 观: '観', 规: '規', 视: '視', 览: '覧', 觉: '覚', 亲: '親',
  // その他（イベント名・会場名に出やすいもの）
  时: '時', 对: '対', 样: '様', 应: '応', 图: '図', 员: '員', 长: '長', 东: '東',
  马: '馬', 买: '買', 卖: '売', 变: '変', 单: '単', 头: '頭', 处: '処', 备: '備',
  复: '複', 战: '戦', 举: '挙', 术: '術', 机: '機', 权: '権', 杀: '殺', 极: '極',
  构: '構', 标: '標', 树: '樹', 桥: '橋', 检: '検', 欢: '歓', 汉: '漢', 洁: '潔',
  浓: '濃', 满: '満', 灭: '滅', 灵: '霊', 热: '熱', 爱: '愛', 环: '環', 电: '電',
  疗: '療', 盘: '盤', 确: '確', 础: '礎', 离: '離', 种: '種', 积: '積', 稳: '穏',
  竞: '競', 笔: '筆', 简: '簡', 类: '類', 紧: '緊', 肃: '粛', 肠: '腸', 脑: '脳',
  腾: '騰', 艺: '芸', 节: '節', 苏: '蘇', 药: '薬', 荣: '栄', 营: '営', 蓝: '藍',
  虑: '慮', 补: '補', 风: '風', 飞: '飛', 饭: '飯', 饮: '飲', 饰: '飾', 馆: '館',
  驱: '駆', 骑: '騎', 验: '験', 鱼: '魚', 鲜: '鮮', 鸟: '鳥', 鸡: '鶏', 鹰: '鷹',
  齐: '斉', 齿: '歯', 龄: '齢', 龙: '竜', 显: '顕', 晓: '暁', 枪: '槍', 栏: '欄',
  测: '測', 烦: '煩', 码: '碼', 穷: '窮',
  竊: '窃', 罚: '罰', 罢: '罷', 联: '聯', 脸: '顔', 获: '獲', 萧: '蕭', 虽: '雖',
  袜: '襪', 赛: '賽', 郑: '鄭', 酱: '醤', 释: '釈', 雾: '霧',
  // 2026-09-05 追加。公開データに「专用八無料送迎。」（专＝専）が出ていたため、
  // 同種の取りこぼしをまとめて塞ぐ。日本語に同じ字が無いものだけを選んでいる
  // （历＝歴/暦、发＝発/髪 のように対応先が割れる字は入れない。誤変換になるため）。
  专: '専', 业: '業', 产: '産', 众: '衆', 丰: '豊', 临: '臨', 乡: '郷', 义: '義',
  亚: '亜', 从: '従', 仓: '倉', 仪: '儀', 伟: '偉', 伤: '傷', 优: '優', 华: '華',
  协: '協', 卫: '衛', 厅: '庁', 压: '圧', 园: '園', 圆: '円', 坚: '堅', 奖: '奨',
  妇: '婦', 宁: '寧', 宪: '憲', 审: '審', 层: '層', 岛: '島', 币: '幣', 师: '師',
  广: '広', 库: '庫', 张: '張', 归: '帰', 总: '総', 恶: '悪', 户: '戸', 扬: '揚',
  报: '報', 拟: '擬', 择: '択', 挥: '揮', 换: '換', 摄: '摂', 杂: '雑', 步: '歩',
  毁: '毀', 气: '気', 泽: '沢', 渐: '漸', 滨: '浜', 炮: '砲', 烧: '焼', 牵: '牽',
  狮: '獅', 猎: '猟', 监: '監', 矿: '鉱', 窗: '窓', 粮: '糧', 罗: '羅', 职: '職',
  聪: '聡', 胜: '勝', 荐: '薦', 讯: '訊', 赏: '賞', 辉: '輝', 邮: '郵', 韩: '韓',
  页: '頁',
  // 2026-10-13 追加。RapidOCR が中国語モデルで動いていた期間の誤読に実際に出ていた字
  // （「宇都宫鞋屯地」「役場北驻車場」「小雨决行」）。日本語に無い字だけ。
  宫: '宮', 驻: '駐', 决: '決', 动: '動', 务: '務', 传: '伝', 贵: '貴', 龟: '亀',
};

/**
 * 日本語の表記ゆれをならす（意味は変えない・文字種だけ揃える）。
 *
 * 地本サイトとチラシOCRから来る文字は出どころがばらばらで、同じ内容でも
 * 見た目が揃わない。カード上で不揃いに見えるものだけを対象にする。
 *
 *   半角カナ  … 「｢はたらく車大集合!｣」→「「はたらく車大集合!」」
 *               濁点付き（ﾊﾞ→バ）も正しく合成される
 *   中点      … 「中高校生·大学」→「中高校生・大学」
 *               `·`(U+00B7) は欧文・中国語の区切りで、日本語の `・` とは別字
 *
 * ⚠ 文字列全体に NFKC をかけないこと。全角の記号や英数字まで巻き込んで
 *   「（）」→「()」のように出典の表記を壊す。半角カナの連なりだけに限定する。
 */
function normalizeJaText(raw) {
  const s = String(raw ?? '');
  if (!s) return s;
  return s
    .replace(/[｡-ﾟ]+/g, m => m.normalize('NFKC'))   // 半角カナ・半角括弧
    .replace(/[·•∙]/g, '・');                        // 日本語以外の中点
}

/** 簡体字を日本語（新字体）へ直す。日本語にしかない字はそのまま */
function toJapaneseKanji(raw) {
  const s = String(raw ?? '');
  if (!s) return s;
  let out = '';
  for (const ch of s) out += (SIMPLIFIED_TO_JP[ch] || ch);
  return out;
}

// 日本語では絶対に使わない中国語の字だけを並べる（中国語の文そのものを検出するため）。
//
// 大きな簡体字リストを手で並べるのは危険で、実際に「潜・横・里・谷・条」といった
// 日本語の字を混入させ、正規イベント67件を誤って弾く実装を一度作ってしまった。
// 主役は上の変換表（簡体字→日本語）であって、この判定は最後の受け皿にすぎない。
// 迷ったら足さないこと。1文字の誤りで正規のイベントが消える。
const UNMAPPED_CHINESE_RE = /[这么们咱您吗呢]/;

/**
 * 日本語として扱えない中国語が残っているか（変換後に判定する）。
 * 変換表に無い簡体字・置換文字（文字化け）を検出する。
 */
function hasForeignChinese(raw) {
  const s = String(raw ?? '');
  if (!s) return false;
  if (/\uFFFD/.test(s)) return true;              // 置換文字（文字化け）
  return UNMAPPED_CHINESE_RE.test(toJapaneseKanji(s));
}

/**
 * 表示・遷移に使ってよい URL だけを通す（http/https 以外は捨てる）。
 *
 * イベントの url / imageUrl は外部サイトのスクレイプ・OCR・運営の手動入力と
 * 複数経路で入ってくる。`javascript:` や `data:` が混ざると、リンクを押した
 * 利用者の画面でスクリプトが動く（格納型XSS）。
 * CSP（script-src 'self'）でも javascript: は止まるが、CSP を緩めた瞬間に
 * 穴が開くので、データ側でも経路非依存に落としておく。
 *
 * @param {*} raw
 * @returns {string} 安全な URL。そうでなければ空文字
 */
function safeUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  // 制御文字を挟んで "java\nscript:" のように偽装されるのを防ぐ
  const flat = s.replace(/[\u0000-\u001F\u007F\s]/g, '');
  if (!/^https?:\/\//i.test(flat)) return '';
  return s;
}

/** 全角英数字を半角に変換する（年判定・重複判定の正規化用） */
function toHalfAlnum(s) {
  return String(s || '').replace(/[０-９Ａ-Ｚａ-ｚ]/g,
    ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
}

/**
 * イベント名の前後に付くゴミを整形する（除外ではなく修復）。
 * 例: 「# 海上自衛隊」「&自衛隊…」「NEW6/14&7/11 自衛隊…」「1オンライン説明会」
 */
// ── 告知文の形のタイトルをイベント名の形にする（2026-10-15） ─────────────
// 秋田地本のカレンダー「「あきたNEXTモーターショー(秋田市)」に自衛隊ブース出展します」、
// 大分「別府市で「護衛艦ひゅうが一般公開」を行います。」のように、告知の文がそのままタイトルになっていた。
// 会場（かっこ内の市町村・道の駅など）は splitAnnouncementTitle が place として返す（パーサーが会場欄へ入れる）。
const PLACE_IN_PAREN_RE = /^(.*?)\s*[（(]([^（）()]*(?:市|町|村|区|郡|道の駅)[^（）()]*)[）)]\s*$/;
function splitAnnouncementTitle(raw) {
  let t = String(raw || '').trim();
  let place = '';
  const takePlace = (name) => {
    const m = name.match(PLACE_IN_PAREN_RE);
    if (m && m[1]) { place = m[2].trim(); return m[1].trim(); }
    return name.trim();
  };
  let m;
  // 「○○(市)」に自衛隊ブース出展します
  if ((m = t.match(/^[「｢『](.+?)[」｣』]\s*(?:に|へ|で)\s*(?:自衛隊)?(ブース)?\s*を?\s*(出展|参加|出演)(?:します|いたします|しました|予定)?[!！。]*$/))) {
    const what = m[3] === '出展' ? (m[2] ? '自衛隊ブース出展' : '自衛隊出展') : `自衛隊${m[3]}`;
    return { title: `${takePlace(m[1])}（${what}）`, place };
  }
  // ○○にて自衛隊ブース出展します（会場名だけが書かれている）
  if ((m = t.match(/^(.+?)\s*にて\s*(?:自衛隊)?(ブース)?\s*を?\s*出展(?:します|いたします)?[!！。]*$/))) {
    const where = m[1].trim();
    return { title: `${m[2] ? '自衛隊ブース出展' : '自衛隊出展'}（${where}）`, place: where };
  }
  // ○○フェアに出展します（会場）
  if ((m = t.match(/^(.+?)\s*に\s*(?:自衛隊)?(ブース)?\s*を?\s*出展(?:します|いたします)[!！。]*\s*(?:[（(]([^）)]+)[）)])?$/))) {
    return { title: `${m[1].trim()}（${m[2] ? '自衛隊ブース出展' : '自衛隊出展'}）`, place: (m[3] || '').trim() };
  }
  // ○○市で「△△」を行います。
  if ((m = t.match(/^(.+?)で\s*[「｢『](.+?)[」｣』]\s*を\s*(?:行|おこな)います[!！。]*$/))) {
    return { title: m[2].trim(), place: m[1].trim() };
  }
  // ○○は開催予定です(9/4 12時現在)
  if ((m = t.match(/^(.*?)\s*(?:は)?(?:開催)?予定です[!！。]*\s*(?:[（(][^）)]*現在[）)])?$/))) {
    return { title: m[1].trim(), place };
  }
  return { title: t, place };
}

/** タイトルを整形し、告知文から取り出した会場も返す（会場欄が空のときに使う） */
function cleanEventTitleWithPlace(raw) {
  const out = { place: '' };
  const title = cleanTitleCore(raw, out);
  return { title, place: out.place };
}

function cleanEventTitle(raw) {
  return cleanTitleCore(raw, null);
}

function cleanTitleCore(raw, out) {
  if (!raw) return raw;
  // OCR が日本語の漢字を簡体字として誤読することがあるため、まず日本語へ直す
  // （「关山演习場」→「関山演習場」）。直せない中国語は isJunkOrStubTitle が弾く。
  // あわせて半角カナ・中点の表記ゆれもならす。
  let t = normalizeJaText(toJapaneseKanji(String(raw))).replace(/\s+/g, ' ').trim();
  // 全角英数字→半角（「ｉｎ」「２０２６」等の表記ゆれ統一。記号・カナは触らない）
  t = t.replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  // OCR の読み違い（「自衛隧」「鞋屯地」「合和8年」等）を独自辞書で直す（shared/termDictionary.cjs）
  t = fixMisreadings(t);
  // ファイル形式・サイズの付記（「（PDF：600KB）」「[PDF」「(PDF形式)」「（Word 1.2MB）」「(600KB)」）
  t = t.replace(/\s*[（(［\[【]\s*(?:PDF|Word|Excel|JPE?G|PNG)(?:\s*(?:形式|ファイル|版))?(?:\s*[:：,、/]?\s*[\d.,]+\s*(?:KB|MB|kB|キロバイト|メガバイト))?\s*(?:[）)］\]】]|$)/gi, ' ')
       .replace(/\s*[（(]\s*[\d.,]+\s*(?:KB|MB|kB)\s*[）)]/gi, ' ')
       .replace(/\s*[（(]?(?:別ウィンドウ|新しいウィンドウ|新規ウィンドウ)で開(?:きます|く)[）)]?/g, ' ')
       .replace(/\s*[（(](?:外部リンク|外部サイト)[）)]/g, ' ')
       .replace(/\s*[【（(［\[](?:詳細|詳しく)は?(?:こちら|コチラ)[!！]*[】）)］\]]/g, ' ')
       .replace(/\s+(?:PDF|PDF版)$/i, '')
       .replace(/\s+/g, ' ').trim();
  // 見出しのラベル「［イベント］」「【お知らせ】」「[行事]」（秋田の告知見出し等）
  t = t.replace(/^[［\[【〔](?:イベント|イベント情報|行事|催し|催事|お知らせ|新着)[］\]】〕]\s*/, '');
  // 見出し語「説明会情報 」「イベント情報 」（空白で区切られた先頭のラベル）
  t = t.replace(/^(?:説明会情報|イベント情報|行事予定)\s+/, '');
  // 告知文の形「「○○」に自衛隊ブース出展します」→ イベント名の形（会場はパーサー側で会場欄へ）
  {
    const a = splitAnnouncementTitle(t);
    t = a.title;
    if (out && a.place) out.place = a.place;
  }
  // 画像キャプション「（クリックで拡大します。）」の混入（前後どこでも。新潟等）
  t = t.replace(/[（(]?クリックで拡大します。?[）)]?/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^イベント情報\s*/, '');           // 見出し「イベント情報」の巻き込み
  // 先頭の孤立した閉じ括弧断片「艦艇広報】 ○○」「見学】○○」（開き括弧が欠落した見出しタグ残骸）
  t = t.replace(/^[^【】]{1,6}】\s*/, '');
  // 先頭の波ダッシュ断片「～ YAMACHI BASE」（本文の途中から切れたもの）
  t = t.replace(/^[~〜～\s]+/, '');
  // 先頭のバッジ語の連なり「イベント事前予約制無 料 ○○説明会」（開催条件バッジがタイトルに巻き込まれたもの）
  t = t.replace(/^(?:(?:イベント|事前予約制|予約制|予約不要|入場無料|参加無料|無\s*料)\s*){2,}/, '');
  // 「更新情報New」「新着情報」等の更新バッジ接頭辞（office_html がトピック一覧の
  // 見出しごと拾ったもの。例:「更新情報new 公務員合同説明会…」）
  t = t.replace(/^(?:更新情報|新着情報|最新情報|更新|お知らせ)\s*(?:new|ＮＥＷ|新着)?[\s!！:：・]*/i, '');
  t = t.replace(/^[#＃]+\s*/, '');                 // Markdown見出し残骸
  t = t.replace(/^[★☆●○■□◆◇※]+\s*/, '');     // 装飾記号
  t = t.replace(/^[&＆]+\s*/, '');                 // 連結残骸
  // 「NEW6/14&7/11 」「NEW＼」のような新着マーク＋日付断片・装飾
  t = t.replace(/^(?:NEW|ＮＥＷ|新着)(?=[\s\d０-９!！/／&＆＼\\])[!！]*[\s\d０-９/／&＆.．＼\\]*/, '');
  t = t.replace(/^\d\s*(?=[ァ-ヶ])/, '');          // 「1オンライン説明会」等のページ番号残骸
  t = t.replace(/^\d\s+(?=20\d{2})/, '');          // 「2 2026サマーキャンプ」等の先頭連番残骸
  // 複数イベントが「○○説明会in広島の ○○説明会inふくやまの ○○ガイダンスのご案内」の
  // ように連結したもの → 先頭イベントのみ残す（イベント語が2回以上 かつ 「の␣」連結時）
  if ((t.match(/説明会|ガイダンス|相談会|フェア|見学会/g) || []).length >= 2
      && /(?:説明会|ガイダンス|相談会|フェア|見学会)(?:in[^\sの]+)?の\s/.test(t)) {
    t = t.replace(/((?:説明会|ガイダンス|相談会|フェア|見学会)(?:in[^\sの]+)?)の\s.*$/, '$1');
  }
  // 表の「内容等」列の内訳がタイトルに連結したもの（茨城 setsumeikai 等）
  // 「○○合同説明会【参加団体】・警察・消防・…」→ 一覧以降を切り落とす
  t = t.replace(/\s*【参加団体】.*$/, '');
  t = t.replace(/\s*【場所】.*$/, '');
  t = t.replace(/\s*参加費\s*無料[!！]*$/, '');    // 末尾の宣伝文句
  // 末尾に連結した宣伝フレーズの連なり（帯広の表セル改行連結など）
  // 「公務員合同説明会入場無料！！どなたでも参加できます！！」→「公務員合同説明会」
  t = t.replace(/(?:\s*(?:入場無料|参加無料|参加費無料|どなたでも参加できます|予約不要|事前予約不要)[!！]*)+$/, '');
  // 末尾のCTA誘導「ご応募はコチラ」「お申し込みはこちら」
  t = t.replace(/\s*(?:ご|お)?(?:応募|申し?込み?)は?(?:こちら|コチラ)[!！]*$/, '');
  // 末尾の「のお知らせ」「のご案内」（告知ページ見出しの残り。イベント名としては冗長）
  t = t.replace(/\s*の(?:お知らせ|ご案内)$/, '');
  // 末尾の文書件名「○○募集の件」「○○参加募集の件」（PDFリンク文言の巻き込み）
  t = t.replace(/\s*(?:参加|開催)?募集の件$/, '').replace(/\s*の件$/, '');
  // 末尾のファイル名残骸「…（秋田港）-26[PDF」「…（能代港）-5」（閉じ括弧直後のみ。TC-90等の型番は残す）
  t = t.replace(/(?<=[）)])\s*[-－]\d{1,2}(?:\[[A-Za-z]*)?$/, '');
  // 破損した日付範囲括弧「○○の （～31キオクシアアイーナ）」（開始日が欠けた期間表記の残骸）
  t = t.replace(/\s*の?\s*[（(]\s*[~〜～][^）)]*[）)]\s*$/, '');
  // カレンダーの複数項目連結「公務員合同説明会 平日～令和７年度柏崎入隊激励会」
  // → 後続の別項目（～令和N年度…）を切り落とす（激励会・入隊等の行事語を伴う場合のみ）
  t = t.replace(/\s*\S{0,4}[~〜～]令和[\d０-９元]{1,3}年度\S*(?:激励会|入隊|式典|説明会|見学|まつり).*$/, '');
  t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2700}-\u{27BF}\u{FE0F}\u{1F3FB}-\u{1F3FF}]+\s*$/u, ''); // 末尾の絵文字
  // 「○○！！ 会場名…」のように本文(！/！！)の後ろへ空白区切りで会場名が連結した
  // ものを切り落とす（例:「公務員合同説明会の！！ 帯広とかちプラザ… ～」）。
  // ※ 会場語を含む場合のみ切る。「○○フェスタ!! 2026」等の年号サフィックスは残す
  t = t.replace(/([!！]{1,2})\s+\S*(?:プラザ|センター|ホール|会館|アトリウム|ビル|駐屯地|基地|分屯|庁舎|公園|体育館|ロビー|広場|[\d０-９][FＦ]).*$/u, '$1');
  t = t.replace(/[\s~〜～]+$/u, '');               // 末尾の波ダッシュ・空白（途中切れマーク）
  // 末尾の助詞断片（「○○の」「○○の！！」等、本文が途中で切れたもの）
  t = t.replace(/[のをがはにへと][\s!！。、,，~〜～]*$/u, '');
  t = t.replace(/[（(]\s*[）)]\s*$/, '');         // 末尾の空括弧「（）」
  t = t.replace(/(?<=説明会|見学会|相談会)同日$/, ''); // 「4種説明会同日」等の「同日開催」切れ端
  t = t.trim();
  // 案内所・事務所名だけのタイトルは説明会イベント（会場名がタイトル化したもの）
  // なので、イベント種別が分かる形に補う（例: 京都の説明会一覧）
  if (/^[一-鿿ぁ-んァ-ヶーa-zA-Z0-9０-９]{2,10}(?:募集案内所|地域事務所|出張所)$/.test(t)) {
    t = `自衛隊説明会（${t}）`;
  }
  return t;
}

/**
 * イベント名が「中身のない/不正な」ものか判定する。
 * OCR残骸・申し込み案内・住所/電話混入・様式断片・注記文・スタブを検出。
 */
function isJunkOrStubTitle(title) {
  if (!title) return true;
  const t = toHalfAlnum(title.trim());
  if (/↑.*申し込み/.test(t))                  return true; // 「↑申し込みはこちら↑」
  if (/【?お問合せ|お問い合わせ先/.test(t))     return true; // 「【お問合せ先】」
  if (/〒\s*\d/.test(t))                       return true; // 郵便番号（住所混入）
  if (/\d{2,4}[-－]\d{3,4}[-－]\d{4}/.test(t)) return true; // 電話番号
  if (/及び定員|提出書類|応募方法|様式第|試験期日|受験案内/.test(t)) return true; // 様式・受験案内の断片
  // 採用文書のタイトル（応募のための文書でありイベントではない。
  // 例:「防衛省職員（任期付自衛官）募集要項」「防衛省職員（非常勤隊員）募集案内」。
  // OCR が文書PDFを拾い、募集期間等の日付を開催日と誤認して登録される）
  if (/(?:募集要[項项]|募集案内)$/.test(t))     return true;
  // 採用試験の試験日そのもの（受験案内であり参加型イベントではない。「〜試験説明会」等は通す）
  if (/(?:採用|資格)試験$/.test(t)
      && !/説明会|見学|体験|相談|ガイダンス|フェア|セミナー/.test(t)) return true;
  if (/タイトル不明/.test(t))                  return true; // OCRフォールバックの残骸
  if (/^乗艦受付|受付時刻$/.test(t))           return true; // 艦艇公開ページの受付時刻ラベル行
  if (/最大射程|発射速度|排水量|巡航速度/.test(t)) return true; // 装備スペック表の行（イベント名ではない）
  if (/^\S{0,12}上空を(?:航過|通過)$/.test(t)) return true; // 飛行経路の述語断片（「宮古港上空を航過」）
  if (/^\S{1,6}地本公式$/.test(t))             return true; // サイト名ラベル（「岩手地本公式」）
  if (/^内\s*容\s/.test(t))                    return true; // 様式のラベル行（「内 容 職業概要説明…」）
  // 主催組織名のみ（イベント種別なし。「二戸地区広域行政事務組合消防本部」等）
  if (/(?:消防本部|行政事務組合|市役所|町役場)$/.test(t)
      && !/説明会|見学|体験|まつり|祭|フェア|フェスタ|コンサート|ガイダンス|相談会/.test(t)) return true;
  // 採用試験日程表の行が平坦化されたもの（「医科・歯科幹部 第1回採用試験 第2回採用試験」）
  if (/第[1１一]回採用試験.*第[2２二]回採用試験/.test(t)) return true;
  // 海自の阪神基地隊が「航空自衛隊」と連結された矛盾タイトル（隣接項目の平坦化事故）
  if (/航空自衛隊\s*阪神基地隊/.test(t))       return true;
  // 教育機関名のみ（種別なし。「防衛医科大学校」単独等。説明会・オープンキャンパス付きは通す）
  if (/^(?:防衛医科大学校|防衛大学校|(?:陸上自衛隊)?高等工科学校)$/.test(t)) return true;
  // 募集種目名のみ（受験案内PDFのOCR。例:「一般曹候補生」「幹部候補生・幹部候補曹」）
  // （「医科・菌科韓部」のような OCR の字形崩れ＝歯→菌・幹→韓 も同じ扱い）
  if (/^(?:一般曹候補生|自衛官候補生|幹部候補生|予備自衛官補?|医科・?[歯菌]科[幹韓]部|技術曹|貸費学生)(?:[・,、][一-鿿ァ-ヶa-zA-Z・]{0,15})?$/.test(t)) return true;
  // 住所の混入（「○丁目35-8」等。県名なしの「德島市…」形式は従来の住所ルールを素通りした）
  if (/丁目[\d０-９]{1,3}[-－‐][\d０-９]/.test(t)) return true;
  if (/入札公告|オープンカウンター|実施要領|仕様書|契約担当官/.test(t)) return true; // 調達・契約文書（イベントではない）
  if (/チラシを参照|参照願います/.test(t))      return true; // 注記文の混入
  // リンク文言の単独タイトル（「ダウンロード」「こちら」等）
  if (/^(?:ダウンロード|詳細|詳しくは|こちら|チラシ[\d０-９]*|PDF|画像|リンク)$/i.test(t)) return true;
  // 誘導ボタンの文言が単独でタイトル化したもの（2026-09 福岡「詳しくみる」）。完全一致のみ
  if (/^(?:詳しく(?:みる|見る)|詳細を(?:みる|見る)|詳細はこちら|もっと(?:みる|見る)|こちらから|(?:お?申し?込み?|申込|お申し込み)はこちら)[>＞›»→\s]*$/.test(t)) return true;
  // サイトの規約・利用案内（イベント語を含んでいても文書であってイベントではない。
  // 2026-09 兵庫「自衛隊兵庫地方協力本部ホームページのコンテンツ利用について」）
  if (/(?:コンテンツ(?:の)?利用について|利用規約|サイトポリシー|プライバシーポリシー|個人情報(?:の)?保護方針|著作権について|リンクについて)$/.test(t)) return true;
  // 本文の断片（受付時刻の注記）が単独でタイトル化したもの（「（14:00受付終了）」）
  if (/^[（(]?\s*(?:\d{1,2}[:：]\d{2}\s*)?(?:受付終了|最終受付\s*\d{1,2}[:：]\d{2})\s*[）)]?$/.test(t)) return true;
  // 募集告知（受付期間の告知でありイベントではない。「募集中 【一般曹候補生】募集」）
  if (/^(?:募集中[\s　]*)?【[^】]{2,30}】[\s　]*募集$/.test(t)) return true;
  // サイト内リンクの文言（「自衛官募集ホームページ <自衛官募集X」）
  if (/ホームページ\s*[<＜]|[<＜]\s*自衛官募集|募集ホームページ$/.test(t)) return true;
  // 隊員の募集告知（「2等陸・海・空士（任期制自衛官）】募集」「一般曹候補生募集」）。
  // 参加者募集のイベント（「体験搭乗 参加者募集」等）はイベント語があるので残す
  if (/(自衛官|[陸海空]士|曹候補生|幹部候補生|航空学生|予備自衛官補?)[^。]{0,20}募集(中)?$/.test(t)
      && !/説明会|見学|体験|搭乗|ツアー|参加者|相談会|イベント|フェア|公開/.test(t)) return true;
  // 採用案内の冊子（OCR 崩れ「今和8年度自衛官等探用案内」＝令和/採用 を含む）
  if (/(?:採用|探用)案内(?:\s*[（(][^）)]*[）)])?$/.test(t) && !/説明会|相談会|ガイダンス|セミナー|フェア/.test(t)) return true;
  // ファイルのダウンロード案内（「ダウンロード（PDF形式）」「PDFをダウンロード令和8年度…」）
  if (/ダウンロード$/.test(t) || (/ダウンロード/.test(t) && !/説明会|相談会|見学|体験|フェア|まつり|祭|公開|演奏会/.test(t))) return true;
  // 資料の種類だけ（「リーフレット」「パンフレット」。2026-11 東京: 採用案内PDFのリンク文言がイベント名になり、
  // 表中の最終合格発表日 2027-01-28 で公開・Event 構造化データまで出ていた）
  if (/^(?:リーフレット|パンフレット|チラシ|ポスター|フライヤー)(?:\s*[（(][^）)]*[）)])?$/.test(t)) return true;
  // ファイル形式だけ・ファイル名だけ（「PDF」「○○.pdf」）
  if (/^(?:PDF|Word|Excel)$/i.test(t) || /\.(?:pdf|docx?|xlsx?|jpe?g|png)$/i.test(t)) return true;
  if (/申込み?リンク|応募リンク|広報申込み/.test(t)) return true; // リンク案内の混入
  // ラベル行がタイトル化（「主催:○○」「開催場所:○○」等）
  if (/^(?:主催|共催|開催場所|場所|会場|日時|日程|お問合せ先?)\s*[:：]/.test(t)) return true;
  // 告知・注意書きの文（「○○の申込みは終了しました。」「内容等が変更となる場合があります。」）
  if (/申込み?(?:受付)?は終了(?:しました|いたしました)。?$|場合があります。?$/.test(t)) return true;
  // 会場だけ残った告知（「自衛隊ブース出展」「自衛隊出展」だけ）は会場欄があれば成り立つので除外しない
  // 時間だけの行（「受付時間 9:00～16:00」「開催時間：10時から」）
  if (/^(?:受付|開催|開場|開始|終了)?時間\s*[:：]?\s*\d/.test(t)) return true;
  // 番号付き一覧が平坦化されたもの（2026-10 新潟: 会場図の出店一覧
  // 「1 比角ラーメン・かけうどん（…） 8 金魚すくい（…） 15 占い」がタイトル化）
  if (/^[\d０-９]{1,2}\s+\S.*\s[\d０-９]{1,2}\s+\S/.test(t)) return true;
  // 様式の番号付き項目行（2026-10 東京: 受験案内PDF「2 受付時間 07:30～08:20」）
  if (/^[\d０-９]{1,2}\s+(?:試験日|受付時間|受付|場所|会場|日時|時間|携行品|持ち物|注意事項|お問い?合わせ)/.test(t)) return true;
  // 中国語（日本語へ直せない簡体字）・文字化け。
  // 簡体字の大半は cleanEventTitle が日本語へ変換済みなので、ここに残るのは
  // 対応する日本語が無い＝中国語の文そのものか、壊れたテキスト。
  if (hasForeignChinese(t))                    return true;
  // 変換表に無いOCR残骸（例:「四国大学交流亏」）。日本語では使わない字。
  if (/[亏]/.test(t))                          return true;
  if (/。/.test(t) && t.length >= 30)          return true; // 文章がタイトル化（案内文の混入）
  // 「自衛隊○○地本イベント」「募集案内所イベント」等の中身なしスタブ
  if (/^(?:自衛隊)?(?:.{0,6}地本|募集案内所|地域事務所|出張所)?イベント(?:\s*（[^）]*）)?$/.test(t)) return true;
  // 旧「公式確認」スタブのタイトル（「自衛隊○○地方協力本部のイベント情報」。
  // 2026-07-02 に生成廃止。過去データ・OCRキャッシュからの再混入防御）
  if (/^(?:自衛隊)?.{1,6}地方協力本部の?イベント情報?$/.test(t)) return true;
  // 部隊・組織名だけでイベント種別（見学・説明会等）が無いタイトル
  // （OCRがチラシ最上部の部隊名だけを拾ったもの。例:「海上自衛隊」「自衛隊仙台病院」）
  // ※ 実在イベントの場合は VERIFIED_OVERRIDES でチラシ照合済みの正式名を登録して救済する
  if (/^(?:陸上|海上|航空)?自衛隊(?:[一-鿿ァ-ヶー]{2,8}(?:病院|救難隊|音楽隊|基地|部隊|駐屯地))?$/.test(t)) return true;
  // 助詞・読点で終わる文の断片（タイトルの途中切れ。例:「最新の」「○○について、」「○○（２回目）から」）
  if (/[をがはにへとの、]$/.test(t))           return true;
  if (/(?:から|より)$/.test(t))                return true;
  // 日本語がほぼ無い断片（例:「1 R.22〜＃2 R.24」）。英語タイトルは許容
  const jp = (t.match(/[぀-ヿ㐀-䶿一-鿿]/g) || []).length;
  if (jp < 3 && !/[A-Za-z]{4,}/.test(t))       return true;
  return false;
}

// ── 検疫（quarantine）: 「疑わしい」タイトルの判定 ─────────────────
//
// isJunkOrStubTitle が「確実に不正」を除外するのに対し、こちらは
// 「新種のゴミの可能性が高いが確定ではない」タイトルを検知する。
// writeOutput はこれに該当するイベントを公開（events.json）へ載せず
// 検疫ファイルへ隔離し、管理者へ通知する（安全側デフォルト）。
// → 2026-07-03 の岩手事故（艦艇公開ページの表の行「乗艦受付時刻」等が
//   ルール追加まで3日間公開され続けた）の再発防止。
//
// 【運用】検疫されたタイトルが正規のイベントだった場合は、下の
// APPROVED_TITLES に部分一致パターンを追加すると次回から公開される
// （確定した正式名に直す場合は VERIFIED_OVERRIDES を使う）。

// 検疫を免除する承認済みタイトル（部分一致）。正規と確認できたものだけ追加する。
const APPROVED_TITLES = [
  // 例: 'セリカday',
];

// イベントらしさを示す語（これを含むタイトルは検疫しない＝誤検疫の最小化）
const EVENT_KEYWORD_RE = /説明会|見学|体験|搭乗|公開|まつり|祭|フェス|コンサート|演奏|相談|ガイダンス|ツアー|イベント|教室|大会|式典|行事|講演|セミナー|キャンプ|インターン|オープンキャンパス|オープンスクール|懇談|トークショー|トーク|ラリー|マルシェ|夜市|盆踊り|花火|パレード|展示|航空祭|募集案内|検定|入隊|激励会|音楽隊|ブース|ショー|フライト|クイズ|Quiz|day|Day|DAY|フェア|納涼|夏市|就職|進学|採用|防災/i;

/**
 * 「疑わしい」タイトルか（公開保留＝検疫の対象）。
 * イベント語を含まず、かつ非イベントの兆候（ラベル語・組織名のみ・装備スペック・
 * 述語断片・様式行）がある場合のみ true。イベント語なしでも兆候が無ければ
 * 通常公開する（「県民の日」「つばめのチカラ」等の固有名イベントを守る）。
 */
function isSuspiciousTitle(title) {
  if (!title) return false; // 空は isJunkOrStubTitle 側で除外済み
  const t = toHalfAlnum(String(title).trim());
  if (APPROVED_TITLES.some(p => t.includes(p))) return false;
  // OCR の文字化け（英字の直後に小さいカナ。「列スマスキッズJェスク2026」＝クリスマスキッズフェスタの誤読）。
  // 日本語の表記では起きない並びなので、イベント語の有無より先に判定する（2026-12-05 追加）
  if (/[A-Za-z][ァィゥェォャュョヮ]/.test(t)) return true;
  if (EVENT_KEYWORD_RE.test(t)) return false;
  // ラベル語で終わる（表の見出し・案内欄がタイトル化。「乗艦受付時刻」等）
  if (/(?:時刻|時間|方法|要領|一覧|概要|案内図|地図|アクセス|住所|連絡先|電話番号|料金|定員|持ち物|注意事項|受付|申込先|問合せ)$/.test(t)) return true;
  // 組織名で終わる（主催者名のみ。「二戸地区広域行政事務組合消防本部」等）
  if (/(?:本部|市役所|町役場|役場|警察署|消防署|組合|協会|連盟|事務局)$/.test(t)) return true;
  // 装備スペックの行（「最大発射速度:30発／分、最大射程約:5,600m」等）
  if (/速度|射程|排水量|全長|全幅|口径|馬力/.test(t) || /\d[,，]?\d*\s*(?:発|km|kt|ノット|mm|㎜|トン)\b/.test(t)) return true;
  // 述語で終わる断片（「宮古港上空を航過」等の行動記述）
  if (/(?:を|に|へ)[一-鿿]{1,4}$/.test(t)) return true;
  // 句点で終わる＝イベント名ではなく本文の一文（「専用八無料送迎。」等）。
  // 実データ224件のうち句点で終わるタイトルはこの1件だけで、いずれも本文の断片だった
  if (/。$/.test(t)) return true;
  // ラベル行の先頭（「内容 …」「日時 …」等。コロン無し版）
  if (/^(?:内\s*容|日\s*時|場\s*所|会\s*場|期\s*間|対\s*象|主\s*催)\s/.test(t)) return true;
  // 「公式」だけのラベル（「岩手地本公式」等）
  if (/公式$/.test(t)) return true;
  // 会場名で終わる（チラシの会場行がタイトル化。「イーストピアみやこ 2階 多目的ホール」等。
  // イベント語を含むタイトルは冒頭の EVENT_KEYWORD_RE で素通しされるため誤検疫しない）
  // 末尾の区画番号（「…南側駐車場 3・1」）も会場行の一部として扱う
  if (/(?:ホール|センター|プラザ|会館|体育館|アリーナ|ターミナル|グラウンド|広場|岸壁|埠頭|駐車場)(?:\s*[\d・.\-－]+)?$/.test(t)) return true;
  return false;
}

/**
 * 過去イベントアーカイブへ退避してよいイベントか（アーカイブ×検疫の統合ポイント）。
 * アーカイブ候補は「前回 events.json」からも収集されるため、検疫導入前の旧データや
 * 旧ルール時代の不正タイトルが混ざり得る。公開と同じ品質基準で退避を判定する:
 *   - id/date/title が無いものは不可
 *   - office_notice（偽日付スタブ・生成廃止済み）は不可
 *   - isJunkOrStubTitle（確実な不正）は不可
 *   - isSuspiciousTitle（検疫対象＝疑わしい）は不可 … 公開を止めたものを過去ログに残さない
 */
function isArchivableEvent(ev) {
  if (!ev || !ev.id || !ev.date || !ev.title) return false;
  if (ev.source_type === 'office_notice') return false;
  if (isJunkOrStubTitle(ev.title)) return false;
  if (isSuspiciousTitle(ev.title)) return false;
  if (isNonEventDocument(ev)) return false;
  return true;
}

/**
 * 過去年のイベントが現在年の日付で再登録されたものか判定する。
 * 例: サイトに残る2024年の実績一覧を年なし日付として拾い、
 *     現在年(2026)で補完してしまったケース。
 * - タイトル中の西暦がイベント日付の年より古い → 過去物
 * - URL の日付スタンプ（例: 20241027_xxx.pdf）が古い → 過去物
 */
function isStaleDatedEvent(ev) {
  const evYear = parseInt(String(ev.date || '').slice(0, 4), 10);
  if (!evYear) return false;
  const t = toHalfAlnum(ev.title || '');
  const url = String(ev.url || '');
  let durl = url; try { durl = decodeURIComponent(url); } catch { /* keep raw */ }

  // ── タイトル ──────────────────────────────────────────────
  // 西暦（20XX）がイベント年より古い
  for (const m of t.matchAll(/(?:^|\D)(20\d{2})(?:\D|$)/g)) {
    if (parseInt(m[1], 10) < evYear) return true;
  }
  // 和暦（令和元年/令和N年・平成元年/平成N年）。
  // 「年度」は会計年度で当年と1年ずれて表記され得るため、2年以上前のときだけ古いとみなす。
  for (const m of `${t} ${durl}`.matchAll(/(令和|平成)\s*(元|\d{1,2})\s*年(度)?/g)) {
    const base = m[1] === '令和' ? 2018 : 1988;
    const y = base + (m[2] === '元' ? 1 : parseInt(m[2], 10));
    const isFiscal = !!m[3];
    if (isFiscal ? (y <= evYear - 2) : (y < evYear)) return true;
  }

  // ── URL / ファイル名の日付スタンプ ──────────────────────────
  // 西暦8桁: 20YYMMDD_xxx.pdf
  const um = url.match(/\/(20\d{2})\d{4}[^/]*\.(?:pdf|jpe?g|png|gif)/i);
  if (um && parseInt(um[1], 10) < evYear) return true;
  // 和暦スタンプ: R6.9.23 / H31.1.5（令和/平成 + 年 . 月 . 日）。MOD公式の命名規則。
  for (const m of url.matchAll(/(?:^|[^A-Za-z0-9])([RrHh])(\d{1,2})[.\-_]\d{1,2}[.\-_]\d{1,2}/g)) {
    const base = /[Rr]/.test(m[1]) ? 2018 : 1988;
    if (base + parseInt(m[2], 10) < evYear) return true;
  }
  return false;
}

// ── 非イベント文書の判定 ─────────────────────────────────────────
// タイトルだけでは防げない「文書」の混入（福利厚生・待遇の資料、規約、求人企業向け案内、
// ラジオ放送の音声ファイル等）を、URL・会場欄・備考も合わせて判定する。
// 2026-11-23 函館「函館地本就職援護広報」（退職自衛官の雇用に向けた企業向け見学の活動報告。
// チラシ本文は「2月8日、9日…実施した」＝令和7年度の実績。2027-02-08 として公開されていた）も同じ扱い。
// 2026-09 新潟「陸海空自衛官」（福利厚生PDF。会場欄に本文「調機の充足完了及び空調が…」）、
// 兵庫のラジオ放送（.wav）が公開されていた事故の再発防止。

// 文書であることを強く示す語（タイトル・会場欄・URL で判定）
const NON_EVENT_DOC_RE = /福利厚生|待遇|給与|手当|共済|年金|宿舎|服務|利用規約|サイトポリシー|コンテンツ利用|著作権|求人をお考えの企業|退職自衛官の求人|就職援護|採用案内冊子|招集教育|招集訓練|教育訓練日程/;
// URL のファイル名に出る文書の目印（ローマ字表記）
// saiyou(a)nnai = 採用案内（試験日程・合格発表日の一覧表。表中の日付をイベントの開催日と誤読する）
const NON_EVENT_URL_RE = /saiyou-?ann?ai|fukuri|syu+syoku-?engo|shushoku-?engo|kousei-kaizen|riyoukiyaku|kiyaku|privacy|sitepolicy|copyright|kyuyo|teate|kyosai/i;
// 音声・動画ファイル（放送の録音であって参加するイベントではない）
const MEDIA_URL_RE = /\.(?:wav|mp3|m4a|aac|ogg|mp4|mov|wmv)(?:[?#]|$)/i;
// 正式タイトルに明確なイベント語があれば文書扱いしない（「福利厚生説明会」等を救済）
const DOC_RESCUE_RE = /説明会|見学|体験|フェス|まつり|祭|公開|展示|演奏|相談会|イベント|ツアー|大会|式典|行事|オープンキャンパス|セミナー|ガイダンス|フェア/;

/**
 * イベントではない文書・媒体か（公開しない）。
 * @param {object} ev { title, place, notes, url, imageUrl }
 */
function isNonEventDocument(ev) {
  if (!ev) return false;
  if (isProcurementSource({ url: ev.url, text: [ev.title, ev.place, ev.notes, ev.ageRequirement].filter(Boolean).join(' ') }) ||
      isProcurementSource({ url: ev.imageUrl })) return true;
  const title = toHalfAlnum(String(ev.title || ''));
  let url = String(ev.url || '');
  try { url = decodeURIComponent(url); } catch { /* keep raw */ }
  if (MEDIA_URL_RE.test(url)) return true;
  // 採用試験の合格者発表・試験結果（shared/examResult.cjs）
  if (isExamResultEvent(ev)) return true;
  if (DOC_RESCUE_RE.test(title)) return false;
  if (NON_EVENT_DOC_RE.test(title) || NON_EVENT_DOC_RE.test(String(ev.place || ''))) return true;
  if (NON_EVENT_URL_RE.test(url.split(/[?#]/)[0].split('/').pop() || '')) return true;
  // 備考は本文の説明で文書語が出やすいので、規約系の強い語だけを見る
  if (/利用規約|サイトポリシー|コンテンツ利用/.test(String(ev.notes || ''))) return true;
  return false;
}

// ── OCR 由来の不自然な未来日 ───────────────────────────────────────
// チラシ中の別の日付（締切・過年度の実績・電話番号の断片）を開催日と誤読すると、
// 1〜2年先の日付で登録される（2026-09 愛知「高等工科学校生徒説明会」2028-06-20）。
// 一律に消さず、根拠となる年がタイトル/URLに無い OCR 由来のものだけを判定する。
const OCR_SOURCE_RE = /^office_ocr|^office_crawl|ocr/;

/** タイトル/URL に開催年（西暦・令和）の裏付けがあるか。 */
function hasYearEvidence(ev, year) {
  let url = String(ev.url || '');
  try { url = decodeURIComponent(url); } catch { /* keep raw */ }
  const text = `${toHalfAlnum(String(ev.title || ''))} ${url}`;
  if (new RegExp(`(?:^|\\D)${year}(?:\\D|$)`).test(text)) return true;
  const reiwa = year - 2018;
  if (new RegExp(`令和\\s*${reiwa}(?:\\D|$)|(?:^|[^A-Za-z0-9])R${reiwa}[._\\-年]`, 'i').test(text)) return true;
  return false;
}

/** タイトル/URL のファイル名に、開催年より前の西暦（20YY または 20YYMM）が書かれているか。 */
function hasEarlierYearStamp(ev, year) {
  let url = String(ev.url || '');
  try { url = decodeURIComponent(url); } catch { /* keep raw */ }
  const text = `${toHalfAlnum(String(ev.title || ''))} ${url.split(/[?#]/)[0].split('/').pop() || ''}`;
  for (const m of text.matchAll(/(?:^|\D)(20\d{2})(?:0[1-9]|1[0-2])?(?:\D|$)/g)) {
    if (parseInt(m[1], 10) < year) return true;
  }
  return false;
}

/**
 * 不自然な未来日か。'strong'（2年以上先、または開催年より前の年の記載あり）/'warn'（1年以上先）/null。
 * @param {object} ev
 * @param {string} today YYYY-MM-DD
 */
function suspiciousFutureDate(ev, today) {
  if (!ev || !ev.date || !today) return null;
  if (!OCR_SOURCE_RE.test(String(ev.source_type || ''))) return null;
  const days = (Date.parse(`${ev.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  if (!Number.isFinite(days) || days < 365) return null;
  const year = parseInt(ev.date.slice(0, 4), 10);
  if (hasYearEvidence(ev, year)) return null;
  // タイトル/URL に開催年より前の年（「toyota_se202606_11.jpg」＝2026年6月）が書かれている＝日付の誤読の裏付け
  if (hasEarlierYearStamp(ev, year)) return 'strong';
  return days >= 730 ? 'strong' : 'warn';
}

/**
 * 公開（PWA 表示）とは別に、Schema.org Event（JSON-LD）へ出してよいか。
 * 検索結果に誤った「イベント」を出さないよう、公開より厳しくする。
 * @param {object} ev
 * @param {string} [today] YYYY-MM-DD（未来日の判定に使う。省略時は未来日判定なし）
 */
function isEligibleForStructuredEvent(ev, today) {
  if (!ev || !ev.title || !ev.date) return false;
  if (isJunkOrStubTitle(ev.title)) return false;
  if (isSuspiciousTitle(ev.title)) return false;
  if (isNonEventDocument(ev)) return false;
  if (today && suspiciousFutureDate(ev, today)) return false;
  return true;
}

/** 重複判定用の正規化（括弧内・空白・記号・軍種プレフィックスを除去） */
function normForDedup(s) {
  let t = toHalfAlnum(s);
  t = t.replace(/[（(][^）)]*[）)]/g, '');
  // ［艦艇広報］【見学】等の見出しタグ（全角/半角角括弧・隅付き括弧）も除去して比較する
  t = t.replace(/[［\[【][^］\]】]*[］\]】]/g, '');
  t = t.replace(/[\s　・|｜/／&＆!！?？.。、,，:：~〜～\-－]/g, '');
  // 「陸上自衛隊体験型説明会in陸上自衛隊信太山駐屯地」と「体験型説明会in信太山駐屯地」
  // のような軍種名の有無による表記ゆれを同一視する
  t = t.replace(/陸上自衛隊|海上自衛隊|航空自衛隊|自衛隊/g, '');
  // 「○○駐屯地見学会」と「○○駐屯地部隊見学会」の表記ゆれを同一視する
  t = t.replace(/部隊見学/g, '見学');
  return t;
}

/**
 * 同じ日の2件が同じイベントの別表記か（正規化タイトルが一致、または一方が他方を含む）。
 * 例: 募集案内所巡回の「広報活動 ふじざくらFC」と地本パーサーの「ふじざくらＦＣ」。
 * 3文字未満の短いタイトルは誤一致を避けるため比較しない。呼び出し側で開催日の一致を確認すること。
 */
function isSameEventTitle(a, b) {
  const x = normForDedup(a || ''), y = normForDedup(b || '');
  if (x.length < 3 || y.length < 3) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/**
 * 会場欄が「掲載元の案内所名」で埋められただけか（実際の会場が不明）。
 * 募集案内所巡回は会場が取れないとき案内所名を入れ、備考に「掲載元: ○○」を残す
 * （2026-09 山梨「広報活動 ふじざくらFC」の会場「巨摩募集案内所」。実際は小瀬スポーツ公園）。
 */
function isPlaceholderPlace(ev) {
  const place = String((ev && ev.place) || '').trim();
  if (!place) return true;
  return String((ev && ev.notes) || '').includes(`掲載元: ${place}`);
}

/**
 * 2件が同じイベントの別表記か（別経路で重複取得したもの）。
 * 開催日が同じ・タイトルが同一か一方が他方を含む・会場が矛盾しない（どちらかが不明／一致／一方が他方を含む）。
 * 会場まで見るのは、同じ日の「自衛隊職業説明会」がハローワーク違いで複数ある場合に別イベントを消さないため。
 */
function isLikelySameEvent(a, b) {
  if (!a || !b || !a.date || a.date !== b.date) return false;
  if (!isSameEventTitle(a.title, b.title)) return false;
  if (isPlaceholderPlace(a) || isPlaceholderPlace(b)) return true;
  const pa = normForDedup(a.place), pb = normForDedup(b.place);
  if (!pa || !pb) return true;
  return pa === pb || pa.includes(pb) || pb.includes(pa);
}

/**
 * 同一地本内の重複イベントを統合する。
 * 同一日付で、名称が一致（または一方が他方を含む）し、場所が両立する
 * （どちらか空・一致・包含）場合のみ重複とみなす。
 * ※ 同名でも場所が異なるイベント（例: 同日の説明会を複数事務所で開催）は残す。
 * 重複時は情報量の多い方（場所・時間・備考あり）を残す。
 */
/** URL のファイル名（拡張子なし・小文字）。同一チラシの jpg/pdf 版を同一視するための鍵 */
function urlBasename(u) {
  const m = String(u || '').match(/\/([^/?#]+)\.(?:pdf|jpe?g|png|gif|webp)(?:[?#]|$)/i);
  return m ? m[1].toLowerCase() : '';
}

function dedupEvents(list) {
  const kept = [];
  const score = e => String(e.title || '').length
    + (e.place ? 5 : 0) + (e.time ? 3 : 0) + (e.endDate ? 2 : 0) + (e.url ? 1 : 0) + (e.notes ? 1 : 0);
  for (const ev of list) {
    const n = normForDedup(ev.title || '');
    const ub = urlBasename(ev.url);
    let merged = false;
    for (let i = 0; i < kept.length; i++) {
      const k = kept[i];
      if (k.ev.date !== ev.date) continue;
      const sameTitle = k.n === n && n.length > 0;
      const contained = !sameTitle && k.n.length >= 8 && n.length >= 8
        && (k.n.includes(n) || n.includes(k.n));
      if (!sameTitle && !contained) continue;
      // 同名・同日で、同一ソースファイル（チラシの jpg/pdf 版違い等）なら
      // 場所欄の書き方（実会場名 vs 事務所名）が違っても同一イベントとして統合する
      const sameAsset = sameTitle && ub && ub === k.ub;
      if (!sameAsset) {
        const pk = normForDedup(k.ev.place || '');
        const pe = normForDedup(ev.place || '');
        // 場所が両方あり、かつ別物なら別イベント
        if (pk && pe && pk !== pe && !pk.includes(pe) && !pe.includes(pk)) continue;
      }
      if (score(ev) > score(k.ev)) kept[i] = { ev, n, ub };
      merged = true;
      break;
    }
    if (!merged) kept.push({ ev, n, ub });
  }
  return kept.map(k => k.ev);
}

/**
 * チラシ実物との目視照合で確定した修正の恒久登録テーブル。
 *
 * OCRキャッシュは誤ったタイトルを保持し続けるため、events.json を直接
 * 修正しても次のスクレイプで再発する。ここに登録すれば writeOutput が
 * 毎回適用するので再発しない。
 * 【運用】CIの品質チェックで不正タイトルが検出されたら、必ずチラシ実物
 * （url/imageUrl のPDF/画像）を目視照合し、正しい値をここに追加すること。
 * マッチは URL の固有部分（＋必要なら日付）で行う。チラシが差し替わって
 * URLが変われば自動的に適用されなくなる（新チラシは新規OCRされる）。
 */
const VERIFIED_OVERRIDES = [
  // 新潟: OCRが「てんりゅう」を「てんゆう」と脱字（チラシ: 令和8年7/18-20 新潟西港）
  { urlIncludes: 'r8.7.18tenryu.pdf',
    set: { title: '訓練支援艦てんりゅう 一般公開', endDate: '2026-07-20', category: '一般公開' } },
  // 岩手: チラシ最上部の部隊名/キャッチコピーだけが拾われ「見学」等が欠落
  { urlIncludes: 'shokubataiken.pdf',
    set: { title: '自衛隊職場体験（岩手駐屯地）', category: '体験' } },
  { urlIncludes: 'akitabuntonkichi.pdf',
    set: { title: '航空自衛隊秋田分屯基地（秋田救難隊）見学', place: '航空自衛隊秋田分屯基地', category: '体験' } },
  { urlIncludes: '/sendai.pdf',
    set: { title: '自衛隊仙台病院・東北方面衛生隊見学', category: '体験' } },
  { urlIncludes: '/hachinohe.pdf',
    set: { title: '海上自衛隊八戸航空基地見学', category: '体験' } },
  // 岩手: 1つのPDFに2会場（チラシ: 6/20花巻なはんプラザ・6/27北上市生涯学習センター）。
  // ファイル名(kitakami)から場所を誤推定していた
  { urlIncludes: 'kitakami.pdf', date: '2026-06-20', set: { place: 'なはんプラザ（花巻市）' } },
  { urlIncludes: 'kitakami.pdf', date: '2026-06-27', set: { place: '北上市生涯学習センター' } },
  // 岡山: チラシ名称の後半が欠落。
  // ※ 別イベント（6/23 防衛大学校オンライン説明会）が同じPDF URLを誤共有して
  //   いるため、必ず日付でスコープすること（URLだけだと誤適用する）
  { urlIncludes: 'bouidai_open.pdf', date: '2026-06-20',
    set: { title: '防衛医科大学校 OPEN CAMPUS 2026' } },
  // 新潟・柏崎: 会場図の出店一覧「1 比角ラーメン… 8 金魚すくい…」がタイトルに、交通規制の注記が会場に
  // なっていた（2026-10-13 チラシ実物で照合: 第48回比角コミュニティ祭 比角ストリートフェスティバル
  // 10月18日(日)10:00～14:30。自衛隊は活動広報・装備品/車両展示・ミニ制服体験のブース出展）
  // ※掲載元の拡張子が .pdf → .jpg に変わり一致しなくなっていた（2026-10-14）。拡張子なしで一致させる
  { urlIncludes: 'r8.10.18kasiwazakimaturi2', date: '2026-10-18',
    set: { title: '第48回比角コミュニティ祭 比角ストリートフェスティバル', place: '比角ストリートフェスティバル会場',
           time: '10:00～14:30', category: '地域参加' } },
  // ── 2026-10-14 掲載中イベントの一次ソース照合（チラシ実物・掲載ページ）で確定した修正 ──
  // 東京: 旧OCRの誤読「防衛省自行隧説明」。チラシ: 防衛省・自衛隊 NIGHT説明会 10/19(月)～10/23(金) 17:00～21:00 西東京地域事務所
  { urlIncludes: 'nishitokyo/img/1019-1023_night', date: '2026-10-19',
    set: { title: '自衛隊NIGHT説明会', endDate: '2026-10-23', endWeekday: '金', time: '17:00～21:00', place: '西東京地域事務所', category: '説明会' } },
  // 群馬: 誤読「一良品七夢老届付石百貨市」、日付はチラシ下部の表示期限（10/31）を誤採用。
  // チラシ: 第28回百貨市 ～良い品と夢を届ける百貨市～ 太田市立太田高等学校 10/17(土)・18(日) 10:00～14:00
  { urlIncludes: 'gunma/sozai/event/20261017-18-2',
    set: { title: '第28回百貨市（太田市立太田高等学校）', date: '2026-10-17', weekday: '土', endDate: '2026-10-18', endWeekday: '日',
           time: '10:00～14:00', place: '太田市立太田高等学校', category: '地域参加' } },
  // 茨城: 誤読「動勿大集合！in下檐况」。チラシ: 働くクルマ大集合！in下檜沢 令和8年10/25 10:00～15:00 旧檜沢小学校グラウンド
  { urlIncludes: 'jimusho/img/hitachi/20261025_l', date: '2026-10-25',
    set: { title: '働くクルマ大集合！in下檜沢', place: '旧檜沢小学校グラウンド', time: '10:00～15:00', category: '地域参加' } },
  // 石川: 誤読「陵上自衛隧多用途入口一HH-1J体搭秉」。チラシ: 陸上自衛隊多用途ヘリコプターUH-1J体験搭乗 2026.11.14(土) 陸上自衛隊八尾駐屯地
  { urlIncludes: 'ishikawa/event29/tirasi/taikentoujou', date: '2026-11-14',
    set: { title: '陸上自衛隊多用途ヘリコプターUH-1J体験搭乗', place: '陸上自衛隊八尾駐屯地', category: '体験' } },
  // 福井: 誤読「陵海空自衛隊福井市中八L一下寒行」。掲載ページ: 陸海空自衛隊福井市中パレード 2026.11.7(土) フェニックス通り・福井市中央公園
  { urlIncludes: 'fukui/contents/9-event/images/2026_shichu-parade', date: '2026-11-07',
    set: { title: '陸海空自衛隊福井市中パレード', place: 'フェニックス通り・福井市中央公園', category: '広報活動' } },
  // 新潟: 複数の祭名が連結し「令和7年度」まで混入。チラシ: 柏崎工業高校 睦友祭 自衛隊展示＆体験ブース 10/24(土) 10:00～14:30
  { urlIncludes: 'niigata/files/event/r8.10.24kashiwazaki', date: '2026-10-24',
    set: { title: '柏崎工業高校 睦友祭（自衛隊展示＆体験ブース）', place: '柏崎工業高校', address: '新潟県柏崎市栄町5-16', time: '10:00～14:30', category: '地域参加' } },
  // 長崎: 誤読「寒施二一十一」・年の取り違え（2027-03-29 で掲載）。チラシ: 竹松駐屯地 創立73周年 3月29日 0900～1500（年の記載なし）。
  // 竹松駐屯地は1953年創立のため73周年＝2026年。ファイル名も 2026_takematu.pdf → 2026-03-29（終了済み）
  { urlIncludes: 'nagasaki/pdf/event/2026_takematu', date: '2027-03-29',
    set: { title: '竹松駐屯地創立73周年記念行事', date: '2026-03-29', weekday: '日', time: '09:00～15:00', place: '陸上自衛隊竹松駐屯地', category: '記念行事' } },
  // 富山: 誤読「富山自衛隧演奏会」・日付の誤り（11/18）。チラシ: 富山自衛隊演奏会 Music Festa 2026 in TOYAMA 12.13 オーバード・ホール 中ホール
  { urlIncludes: 'toyama/content/04-event/images/2026ivento', date: '2026-11-18',
    set: { title: '富山自衛隊演奏会 Music Festa 2026 in TOYAMA', date: '2026-12-13', weekday: '日', place: 'オーバード・ホール 中ホール', category: '演奏会' } },
  // 群馬: 会場の行をタイトルにしていた（「役場北駐車場/保健七久一」）。チラシ: よしおかふるさと祭り 令和8年10月18日(日) 9:00～15:00
  { urlIncludes: 'gunma/sozai/event/20261018-3', date: '2026-10-18',
    set: { title: 'よしおかふるさと祭り', place: '吉岡町役場北駐車場・保健センターほか', time: '09:00～15:00', category: '地域参加' } },
  // 新潟: 誤読「比角二祭」。チラシ: 第48回比角コミュニティ祭 前日祭 10/17(土) 10:00～15:00 比角コミセン・東部公園
  { urlIncludes: 'niigata/images/event/r8.10.18kasiwazakimaturi.', date: '2026-10-17',
    set: { title: '第48回比角コミュニティ祭 前日祭', place: '比角コミセン・東部公園', time: '10:00～15:00', category: '地域参加' } },
  // 新潟: 会場の誤り（パルムート新発田）。チラシ: ハローワーク新発田 職業説明会 令和8年11月4日(水) 10:00～12:00 ハローワーク新発田4階（新発田市日渡96）
  { urlIncludes: 'niigata/images/honbu/r8.11.4shibatahwsetumeikai', date: '2026-11-04',
    set: { title: 'ハローワーク新発田 自衛隊職業説明会', place: 'ハローワーク新発田4階', address: '新潟県新発田市日渡96', time: '10:00～12:00', category: '説明会' } },
  // 福島: 掲載ページ: 実施日時 令和8年12月20日(日)～12月22日(火)（終了日が欠落していた）
  { pref: 'fukushima', titleIncludes: '横須賀基地 インターンシップ', date: '2026-12-20',
    set: { endDate: '2026-12-22', endWeekday: '火' } },
  // 複数日開催の終了日（チラシ記載）
  { urlIncludes: '2026taikenfes.pdf',      set: { endDate: '2026-07-27' } }, // 函館 7/25-27
  { urlIncludes: '202608premium-tour.pdf', set: { endDate: '2026-08-19' } }, // 福井 8/17-19
  { urlIncludes: '0627-27_josei.jpg',      set: { endDate: '2026-06-27' } }, // 東京 6/26-27
  // 徳島: OCRが場所行を文字化けタイトル化（チラシ: 官公庁合同公務員職業説明会 7/4 四国大学交流プラザ）
  { urlIncludes: 'setumei/setumei02.pdf',
    set: { title: '官公庁合同 公務員職業説明会', place: '四国大学交流プラザ（徳島市）', time: '13:00～16:40', category: '説明会' } },
  // 茨城: setsumeikai.html の表が 7/28 つくば市説明会の会場を前行と同じ「土浦市役所」と
  // 記載しているが、土浦地域事務所ページ（jimusho/tsuchiura.html）では
  // 「イオンモールつくば 3Fイオンホール」と明記（2026-07-17 両ページ照合。開催市とも整合）。
  // このイベントは url が無いため pref+date+titleIncludes でマッチさせる
  { pref: 'ibaraki', date: '2026-07-28', titleIncludes: 'つくば市公安系公務員',
    set: { place: 'イオンモールつくば 3Fイオンホール' } },
  // ── 2026-07-17 全件監査での照合確定分 ─────────────────────
  // 岩手・宮古: チラシの会場行がタイトル化（チラシ: 公務員合同説明会 8/6(木)13:30～17:00）
  { urlIncludes: 'until20260806/miyako.pdf',
    set: { title: '公務員合同説明会（宮古地区）', place: 'イーストピアみやこ 2階 多目的ホール',
           time: '13:30～17:00', category: '説明会' } },
  // 岩手・二戸: OCRがタイトル前半の「こうむいん の」だけ拾った
  // （チラシ: こうむいん の はたらくくるま大集合 in ニコア 8/1(土)10:00～15:00）
  { urlIncludes: '20260801ninohe.pdf',
    set: { title: 'こうむいんのはたらくくるま大集合 in ニコア',
           place: '二戸ニコアショッピングセンター 特設臨時駐車場', time: '10:00～15:00', category: '体験' } },
  // 山口: 機関名の羅列だけが拾われた（チラシ: 警察・消防・自衛隊 合同採用説明会 7/18(土)9:00～12:00 防府市消防本部）
  { urlIncludes: 'setumeikai_yama080718.pdf',
    set: { title: '警察・消防・自衛隊 合同採用説明会', category: '説明会' } },
  // 熊本: OCR誤読「現場の仕事体夏。」（チラシ: 2026 SUMMER INTERNSHIP 8/24(月)～28(金)
  // 健軍/北熊本/高遊原、対象 大学生・専門学校生、応募7/10～7/30 フォームのみ）
  { urlIncludes: '20260824_28_intern.pdf',
    set: { title: '夏休み、自衛隊のリアル職場体験 2026 SUMMER INTERNSHIP', endDate: '2026-08-28',
           place: '健軍駐屯地・北熊本駐屯地・高遊原分屯地', time: '', category: '体験',
           ageRequirement: '大学生・専門学校生', deadline: '7月30日（木）', tag: '事前申込制' } },
  // 秋田: 「すおう in秋田港」（チラシ: 多用途支援艦すおう一般公開 7/25-26 中島埠頭2号岸壁）。
  // 同日の iCal 側「［艦艇広報］多用途支援艦すおう一般公開(秋田港)」と dedup で統合される名称にする
  { urlIncludes: '20260725_26.pdf',
    set: { title: '多用途支援艦すおう一般公開(秋田港)', endDate: '2026-07-26', category: '艦艇公開',
           time: '', notes: '7/25 09:00～12:00・13:00～16:00／7/26 09:00～12:00（乗艦締切は各回30分前）' } },
  // 帯広: 種別欠落（掲載元: 海自艦艇広報・一般公開 7/24～26 釧路港耐震旅客船ターミナル）。url無し
  { pref: 'obihiro', date: '2026-07-24', titleIncludes: '護衛艦「やはぎ」',
    set: { title: '護衛艦「やはぎ」一般公開', endDate: '2026-07-26', category: '艦艇公開',
           notes: '7/24・7/25は13:30～15:30、7/26は09:00～15:30' } },
  // 広島: WPページ名がそのままで名称不足（ページ: マイナビ転職 7/25(土)10:00～16:00 広島コンベンションホール・自衛隊ブース出展）
  { urlIncludes: '/hiroshima/events/3830/',
    set: { title: 'マイナビ転職（自衛隊ブース出展）', place: '広島コンベンションホール', time: '10:00～16:00' } },
];

/** イベントに検証済み修正を適用する（writeOutput から毎回呼ばれる） */
function applyVerifiedOverrides(ev) {
  if (!ev) return ev;
  const u = String(ev.url || '') + ' ' + String(ev.imageUrl || '');
  let out = ev;
  for (const o of VERIFIED_OVERRIDES) {
    // urlIncludes / titleIncludes のどちらかは必須（誤って全件へ適用しないためのガード）
    if (!o.urlIncludes && !o.titleIncludes) continue;
    if (o.urlIncludes && !u.includes(o.urlIncludes)) continue;
    if (o.titleIncludes && !String(ev.title || '').includes(o.titleIncludes)) continue;
    if (o.pref && ev.pref !== o.pref) continue;
    if (o.date && ev.date !== o.date) continue;
    out = { ...out, ...o.set };
  }
  return out;
}

/** 文字列フィールドが実質空か（OCR/JSONが文字列 "null" 等を返すことがある） */
function isEmptyFieldText(v) {
  return v == null || /^(null|undefined|なし|未定|不明|-|ー|―|—)$/i.test(String(v).trim());
}

/**
 * 「場所」欄のゴミを整形する。
 * - OCRがMarkdown表で返した「| 会場名 |」のパイプ残骸を除去
 * - 巡回元の事務所リスト（「A事務所・B事務所 ほか1拠点」等）は会場ではないため
 *   空にする（誤った場所を出すより空欄の方が良い）
 * - ジオコーダの整形住所が混入した「会場名, 日本、〒123-4567 住所…」→ 会場名だけにする
 * - 「・○○見学・△△体験…」のように活動内容の羅列で会場語を含まないものは会場ではない → 空
 */
function cleanPlaceText(raw) {
  if (isEmptyFieldText(raw)) return '';
  // 会場名も簡体字を日本語へ直し、半角カナ・中点の表記ゆれをならす
  // （「关山演习場」→「関山演習場」、「中高校生·大学」→「中高校生・大学」）
  let p = normalizeJaText(toJapaneseKanji(String(raw))).replace(/\s+/g, ' ').trim();
  p = p.replace(/^[|｜\s]+|[|｜\s]+$/g, '').trim(); // Markdown表残骸
  // ジオコーダの整形住所サフィックス（「, 日本、〒…」「〒123-4567 住所」）を除去
  p = p.replace(/[,、]\s*日本[,、].*$/, '').trim();
  p = p.replace(/[,、]?\s*〒\s*\d{3}-?\d{0,4}.*$/, '').trim();
  if (/ほか\d+拠点$/.test(p)) return '';            // 巡回元事務所リスト
  // 複数の事務所・案内所の列挙も巡回元リスト（実会場は通常1つ）
  const officeCount = (p.match(/事務所|案内所|出張所|分駐所/g) || []).length;
  if (officeCount >= 2 && /・/.test(p)) return '';
  // 先頭「・」で始まる活動内容の羅列（会場を示す語が無い）は会場ではない
  const VENUE_KW = /会場|駐屯地|基地|分屯|港|駅|公園|ホール|センター|会館|プラザ|体育館|アリーナ|庁舎|大学|学校|モール|広場|グラウンド|市役所|町役場|役場|神社|寺|城|イオン|ドーム|スタジアム|球場|美術館|博物館|図書館/;
  if (/^・/.test(p) && !VENUE_KW.test(p)) return '';
  return p;
}

// 都道府県名（address 分離の目印）
const PREF_NAMES_RE = new RegExp(
  '(北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)'
);
// 市区町村＋番地（都道府県名を伴わない住所の目印）
const CITY_ADDR_RE = /[一-鿿ぁ-んァ-ヶ]{1,6}[市区町村](?:[一-鿿ぁ-んァ-ヶ]{0,8})?[0-9０-９]{1,4}\s*(?:丁目|番地|番|号|[-−－])/;

/**
 * place に会場名と住所が連結している場合、住所を address 側へ分離する（純粋）。
 * 例: 「郡山労働福祉会館 郡山市虎丸町7番7号」→ place「郡山労働福祉会館」/ address「郡山市虎丸町7番7号」
 * - 目印は「都道府県名」または「市区町村＋番地」。会場か住所のどちらかが空になる分割はしない。
 * - address が既にあれば上書きしない。表示の質と天気ジオコーディングの精度を両立させる。
 * @returns {{place:string, address:string}}
 */
function splitPlaceAddress(rawPlace, existingAddress) {
  let place = String(rawPlace || '').replace(/\s+/g, ' ').trim();
  const address = String(existingAddress || '').trim();
  if (!place) return { place, address };
  const commit = (idx) => {
    const p = place.slice(0, idx).replace(/[\s（(、,・]+$/, '').trim();
    const a = place.slice(idx).replace(/^[\s（(]+/, '').replace(/[）)\s]+$/, '').trim();
    if (!p || !a) return null; // 会場か住所が空になる分割はしない
    return { place: p, address: address || a };
  };
  let m = place.match(PREF_NAMES_RE);       // 1) 都道府県名から（先頭でない場合）
  if (m && m.index > 0) { const r = commit(m.index); if (r) return r; }
  m = place.match(CITY_ADDR_RE);            // 2) 市区町村＋番地
  if (m && m.index > 0) { const r = commit(m.index); if (r) return r; }
  return { place, address };
}

/**
 * 「時間」欄を正準形 `HH:MM～HH:MM`（波ダッシュ ～ 統一）へ整形する。
 * - 「N時M分」「N時」「N時半」「午前/午後」「HHMM（4桁）」「から」「-/〜/~」を変換
 * - 受付/開場/※注記や、時刻(数字)を含まないラベル断片（「一般公開時間」「開」）は除去
 * - 不明・"null" 等は空。複数部制・複数日の表記は構造を保ったまま区切り/注記のみ整える
 */
function cleanTimeText(raw) {
  if (isEmptyFieldText(raw)) return '';
  let t = String(raw).trim();
  if (/^終日$/.test(t)) return '終日';                 // 正準値（終日開催）
  if (!/\d/.test(t)) return '';                       // 時刻情報なし（ラベル/断片）
  t = t.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); // 全角数字→半角
  // 先頭の開催日プレフィックス（date と重複する情報。「8/28(金）10:00～15:00」等。
  // 括弧の全半角混在にも対応）
  t = t.replace(/^\d{1,2}\s*[/／.]\s*\d{1,2}\s*[（(][月火水木金土日祝・]{1,3}[）)]?\s*/, '');
  // 受付・開場・開演の補足（括弧・…以降・※以降）を除去
  t = t.replace(/[（(][^）)]*(?:受付|開場|開演)[^）)]*[）)]/g, '');
  t = t.replace(/[…‥][^、,]*受付[^、,]*/g, '');
  t = t.replace(/\s*※.*$/, '');
  // 午前/午後（午後N時→(N%12)+12時）
  t = t.replace(/午前\s*(\d{1,2})\s*時/g, (m, h) => `${h}時`);
  t = t.replace(/午後\s*(\d{1,2})\s*時/g, (m, h) => `${(Number(h) % 12) + 12}時`);
  // 午前/午後＋コロン形式（例: 午前10:30 → 10:30、午後1:30 → 13:30）
  t = t.replace(/午前\s*(\d{1,2})(:\d{2})/g, (m, h, mm) => `${h}${mm}`);
  t = t.replace(/午後\s*(\d{1,2})(:\d{2})/g, (m, h, mm) => `${(Number(h) % 12) + 12}${mm}`);
  // 「N時M分」「N時半」「N時」→ HH:MM
  t = t.replace(/(\d{1,2})\s*時\s*(\d{1,2})\s*分/g, (m, h, mm) => `${h}:${mm.padStart(2, '0')}`);
  t = t.replace(/(\d{1,2})\s*時半/g, (m, h) => `${h}:30`);
  t = t.replace(/(\d{1,2})\s*時/g, (m, h) => `${h}:00`);
  t = t.replace(/\s*から\s*/g, '～');                  // 「14:00から16:00」
  // 区切り（波ダッシュ・チルダ・各種ハイフン）→ ～
  t = t.replace(/[〜~－―—]/g, '～').replace(/(?<=\d)\s*-\s*(?=\d)/g, '～');
  // 4桁 HHMM（前後が数字/コロンでない）→ HH:MM
  t = t.replace(/(?<![\d:])(\d{2})(\d{2})(?![\d:])/g, (m, h, mm) => (Number(h) <= 23 && Number(mm) <= 59) ? `${h}:${mm}` : m);
  // H:MM → 0H:MM（時を2桁化）
  t = t.replace(/(?<![\d:])(\d):(\d{2})/g, '0$1:$2');
  // 複数枠の番号・部ラベル（「①10:00②15:00」「第1部10:00～12:00 第2部13:00～」）は
  // ラベルを外して「／」区切りへ統一
  t = t.replace(/[\s、,]*[①-⑳][\s、,]*/g, '／');
  t = t.replace(/[\s、,]*第[一二三四五1-5]部[\s、,]*/g, '／');
  // 複数部制の区切り（「、」「,」で時刻が続く）は「／」に統一
  // 例: 「10:30～11:30、13:30～14:30」→「10:30～11:30／13:30～14:30」
  t = t.replace(/(\d{2}:\d{2})\s*[、,]\s*(?=\d{1,2}:\d{2})/g, '$1／');
  t = t.replace(/／{2,}/g, '／').replace(/^／+/, '');
  t = t.replace(/\s+/g, ' ').replace(/\s*～\s*/g, '～').trim();
  t = t.replace(/^[、,～\s]+|[、,\s～／]+$/g, '').trim();
  return t;
}

const EN_WEEKDAY = { sun: '日', mon: '月', tue: '火', wed: '水', thu: '木', fri: '金', sat: '土' };

/**
 * 「締切」欄を整形する。"null" 等は空、英語表記「7/8 wed.」→「7月8日（水）」。
 * 日付の推測（年補完等）はしない（原文の体裁だけ整える）。
 */
function cleanDeadlineText(raw) {
  if (isEmptyFieldText(raw)) return '';
  const s = String(raw).trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\s*(sun|mon|tue|wed|thu|fri|sat)?\.?$/i);
  if (m) return `${+m[1]}月${+m[2]}日${m[3] ? `（${EN_WEEKDAY[m[3].toLowerCase()]}）` : ''}`;
  return s;
}

module.exports = {
  safeUrl,
  splitAnnouncementTitle,
  cleanEventTitleWithPlace,
  SIMPLIFIED_TO_JP,
  toJapaneseKanji,
  normalizeJaText,
  hasForeignChinese,
  applyVerifiedOverrides,
  cleanEventTitle,
  cleanPlaceText,
  splitPlaceAddress,
  cleanTimeText,
  cleanDeadlineText,
  isEmptyFieldText,
  isJunkOrStubTitle,
  isSuspiciousTitle,
  isArchivableEvent,
  isStaleDatedEvent,
  isNonEventDocument,
  suspiciousFutureDate,
  isEligibleForStructuredEvent,
  hasYearEvidence,
  dedupEvents,
  normForDedup,
  isSameEventTitle,
  isPlaceholderPlace,
  isLikelySameEvent,
  toHalfAlnum,
};
