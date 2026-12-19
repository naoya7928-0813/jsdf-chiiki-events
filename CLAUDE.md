# jsdf-chiiki-events — CLAUDE.md

自衛隊地本（地方協力本部）イベント情報をスクレイピングして表示する PWA。

## プロジェクト構成

```
jsdf-chiiki-events/
├── src/                        # React 18 + Vite 6 フロントエンド
│   ├── components/             # UI コンポーネント
│   │   ├── HomeScreen.jsx      # 地図ホーム画面
│   │   ├── JapanMap.jsx        # SVG 日本地図
│   │   ├── ListScreen.jsx      # イベント一覧（都道府県タブ付き）
│   │   ├── ConsentGate.jsx     # 規約同意ゲート（未同意ならアプリを表示しない）
│   │   ├── NotFoundScreen.jsx  # 404画面（理由別文言＋直近イベントの提示）
│   │   ├── OfflineNotice.jsx   # オフライン/取得失敗のお知らせポップアップ
│   │   └── Shared.jsx          # 共通コンポーネント
│   ├── constants/
│   │   └── legal.js            # 規約・ポリシーの同意バージョン（改定時の再同意判定）
│   ├── data/
│   │   ├── regionMap.js        # 地域・都道府県マッピング（emblem フィールドあり）
│   │   └── prefectureShapes.js # SVG パス + REGION_LABEL_POSITIONS
│   ├── hooks/
│   │   ├── useEvents.js        # events.json フェッチ + 通知管理 + オフライン保持
│   │   ├── usePushSubscribed.js # 通知をオンにしているかだけを見る（バッジ判定用）
│   │   └── useOnline.js        # オンライン/オフライン状態の購読
│   └── utils/
│       └── appBadge.js         # ホーム画面アイコンの未読バッジ（SW と IndexedDB で共有）
├── scraper/                    # Node.js スクレイパー（Playwright + cheerio）
│   ├── index.js                # エントリポイント・PREF_TASKS の地本ループ（カットオフ対応）
│   ├── lib/
│   │   ├── llmClient.js        # 段1/段3 の LLM 呼び出し（Groq→Gemini）
│   │   └── llmCache.js         # LLM 結果のキャッシュ（SHA-256 / TTL 90日）
│   └── parsers/                # 都道府県別パーサー（51 県分＋utils.js）
│       └── utils.js            # guessCategory / guessTag / isPast など共通関数
├── public/
│   ├── 404.html                # 静的パス用の404ページ（/events/<県>.html 等）
│   ├── data/events.json        # スクレイプ結果（全イベントデータ）
│   ├── （data/events-llm-recheck.json に移動。公開サイトでは配信しない）
│   ├── events.html             # 全イベント一覧（SEO向け静的HTML）
│   ├── events/                 # 都道府県別静的ページ（SEO向け・スクレイプ毎に生成）
│   │   └── <pref>.html         # 例: kagawa.html, tokyo.html
│   ├── sitemap.xml             # 全URL一覧（Google Search Console に送信済み）
│   ├── robots.txt              # クローラー制御
│   └── google3d6aa643f6d363c1.html # Google Search Console 所有権確認ファイル
├── scripts/
│   ├── generate-events-html.mjs # events.html / events/<pref>.html / sitemap.xml 生成
│   ├── generate-manifests.mjs   # 配色ごとの manifest-<scheme>.webmanifest 生成
│   └── generate-icons.mjs       # PWA アイコン・ショートカットアイコン生成
├── cloudflare/                 # Cloudflare Workers の入口（2026-12-19 に Vercel から移行）
│   ├── worker.js               # 振り分け（静的ファイル／/api/*／/event/<id>／SPAのパス）
│   └── nodeAdapter.js          # Vercel 形式の (req,res) ハンドラーを Workers で動かす変換
├── wrangler.jsonc              # Workers の設定（無料プラン前提。詳細は docs/CLOUDFLARE_MIGRATION.md）
└── .github/
    ├── actions/deploy-site/    # 本番デプロイ（Cloudflare。トークンが無ければ旧 Vercel）
    └── workflows/
        ├── scrape.yml          # スクレイプ自動化（1日3回 + 本番デプロイ）
        └── deploy.yml          # フロントエンド変更時の自動デプロイ（push トリガー）
```

## 主要コマンド

```bash
# フロントエンド開発サーバー
npm run dev

# 本番ビルド（アイコン生成 → HTML 生成 → Vite ビルド）
npm run build

# スクレイパー実行（OCR APIキーは任意。RapidOCR/Tesseractはローカル実行）
cd scraper && node index.js
```

## デプロイ

- **本番は Cloudflare Workers（無料プラン）**（2026-12-19 に Vercel から移行。Vercel の Hobby 枠超過でサイト全体が 402 で止まったため）。
  手順・利用者側の作業は **`docs/CLOUDFLARE_MIGRATION.md`**。デプロイは `.github/actions/deploy-site`（`CLOUDFLARE_API_TOKEN` があれば
  `wrangler deploy`＋サーバー用シークレットの同期、無ければ旧 Vercel）
- **scrape.yml**: データ変更時のみ本番デプロイ（`changed=true` の場合）
- **deploy.yml**: `src/`, `public/`, `scripts/`, `cloudflare/`, `wrangler.jsonc`, `index.html`, `vite.config.js`, `vercel.json`, `package.json` の変更時に自動デプロイ
- 手動デプロイ: `gh workflow run deploy.yml`
- 必要シークレット: `GROQ_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `OCR_SPACE_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  サーバー用（デプロイ時に Workers のシークレットへ同期）`ADMIN_ACCOUNTS_B64`, `NOTIFY_SECRET`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`,
  `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL`, `VIEW_HASH_SALT`, `SITE_URL`、`NTFY_ADMIN_TOPIC`（管理者向け監視通知）, `NTFY_TOPIC`（旧・地域別の ntfy 配信。scrape.yml が使用）。
  旧 `VERCEL_*` は切り戻し用に残してよい
- ⚠️ **無料プランの上限: Worker の実行は1日10万回・1回あたり CPU 10ms**。静的ファイル（`dist/` の中身）は Worker を通さず無料・無制限。
  - Worker を通すのは `wrangler.jsonc` の `run_worker_first` に書いたパスだけ（`/`・`/api/*`・`/event/*`・SPA のパス・`/admin/*`）。
    **静的ファイルのパスを足さないこと**（全リクエストで Worker が動き、上限を使い切る。Vercel で止まった原因と同じ。テストが検出）
  - CPU を食う処理をサーバーに置かない: 運営ログインの scrypt は**ブラウザで計算**し（`src/utils/adminKdf.js`）、サーバーは SHA-256 の照合だけ
    （パスワードの保存形式は `scryptc$`。`scripts/admin-accounts.mjs convert` が旧 `scrypt$` をパスワード無しで変換する）。
    Web Push は `scripts/send-web-push.mjs` が `/api/notify` を `limit`/`after` で小分けに呼ぶ（1回8件）
  - 共有画像（OGP）は**サイト共通の1枚**（`middleware.js` の `OGP_IMAGE`）。画像生成（旧 `/api/og`）は CPU が重いので廃止した。
    og:title・og:description はイベントごとのまま
- 応答ヘッダーは `vercel.json` の `headers` が唯一の出どころ。ビルド時に `scripts/prepare-cloudflare.mjs` が `dist/_headers` を作り、
  Worker の応答にも同じものを付ける（`shared/hostHeaders.cjs`）
- **運営API（`/api/admin/*`）は `api/admin/[action].js` が振り分ける**。処理本体は `api/admin/_<名前>.js` に置き、
  `[action].js` の `HANDLERS` に足すこと。公開APIを足したら `cloudflare/worker.js` の `API_ROUTES` にも登録する
  （`shared/cloudflareWorker.test.cjs` が登録漏れを検出。Vercel の関数数の上限は切り戻し用に `shared/vercelFunctions.test.cjs` が引き続き検査）
- **deploy.yml のトリガーには `shared/**` と `middleware.js` も含める**。フロントは `shared/*.cjs` を直接 import しているため、ここが漏れると shared だけの修正がサイトに反映されない（2026-08-29 に漏れていたのを修正）

## スクレイパー仕様

- スケジュール: 日本時間 **05:33 / 09:33 / 15:33 開始**（1日3回。scrape.yml の cron `33 20 / 33 0 / 33 6` = UTC）
  - **カットオフ（2026-09-02 導入）**: スロットの **6分前**でスクレイプを打ち切り、
    そこまでに取れた分で公開する。OCR・LLM が長引いて 09:32 や 12:40 に配信されていたのを防ぐ。
    判断は **`shared/scrapeDeadline.cjs`（cron→スロットの対応も含めて唯一の出どころ）**。下記「カットオフ」参照
  - **通知は 08:00〜09:00 / 12:00〜13:00 / 18:00〜19:00(JST) の「配信枠」で送る**（2026-09-05 に点→窓へ変更）。
    運用の考え方は「**枠の中で掲載する**」であって開始時刻ちょうどを狙うのではない。
    枠の開始より早くは配信せず（ジョブ内で `sleep`）、枠の終わりまでに掲載する。
    枠の長さは `WINDOW_MINUTES`（60分）
  - 根拠（2026-08-30 に Actions API で実測）: ジョブ全体 **61.6 / 62.3 / 63.4 分**（準備40秒＋本体約60分＋
    検査・commit・デプロイ・CDN待機 約3分）。**LLM を挟んでも所要はほぼ変わらない**（導入前 62.5 / 62.7 / 63.6 分。
    キャッシュ済みは呼ばず、段3は1実行30件上限のため）。GitHub の起動遅延は実測（直近30回）で
    最小17分・中央値66分・p75 122分。
    枠の開始の147分前に起動し、枠が60分あるので **143分の遅延まで枠内**に収まる（実測 p75 の122分をカバー）。
    点だった頃は83分までで、実測30回中20回＝67%しか収まらず 09:32 のような時刻に出ていた
  - **cron を変えたら通知ステップの `TARGET_UTC` 対応表も必ず直す**（古いままだと待機が効かず、
    スクレイプ完了と同時に通知が飛ぶ）。`timeout-minutes` は待機（最大約83分）を含めて 180 分
  - 分を `:33` にしているのは `:00` が GitHub 側で最も遅延するため（混雑回避）
  - 遅延がこれを超えてスロットを過ぎた場合は即時送信し、`::warning::` と実行サマリの「※定刻外」で分かるようにしている
### カットオフ（配信スロットに間に合わせる打ち切り）

**「予定時刻までに終わらなかったら、その時点で終わっているものを公開する」**。
判断は `shared/scrapeDeadline.cjs` に集約（cron→スロットの対応表もここが唯一の出どころ）。

| 決めごと | 値・場所 | 理由 |
|---|---|---|
| 打ち切り時刻 | **配信枠の終わり**の `RESERVE_MINUTES`（6分）前 | 打ち切り後に品質チェック→commit→デプロイ→CDN伝播(60秒)が要る（実測約3分）。倍の余裕。**枠の開始ではなく終わりから逆算する**（点→窓の変更で締切が60分うしろへ延び、見送る地本が減った） |
| 締切を使わない条件 | 使える時間が `MIN_USEFUL_MINUTES`（15分）未満 | 起動が遅すぎる回で打ち切ると「何も更新せず新着ゼロ」を枠内配信するだけになる。**最後まで走らせて遅れて配信**する |
| 「定刻外」の判定 | **枠の終わりを過ぎたとき**だけ | 開始を過ぎただけで警告を出すと、想定どおりの配信まで定刻外になる |
| 手動実行 | 締切なし | 狙うスロットが無い |
| 打ち切りが効く場所 | 地本ループ／案内所巡回／HQ探索／OCR補完／LLM段3 | どれか1つでも抜けるとそこで時間を使い切って間に合わない |

- ⚠️ **取得できなかった地本は前回データを引き継ぐ**（`keysNeedingCarryOver`）。
  失敗も時間切れも扱いは同じ。ここを漏らすとその地本のイベントが**公開データから丸ごと消える**
  （打ち切り機能で一番怖い壊れ方）。実測で 7地本失敗＋43地本見送りでも 208件→208件で不変を確認済み
- ⚠️ **地本の開始位置は実行ごとにずらす**（`rotationOffset`。歩幅17は50と互いに素）。
  固定順のままだと打ち切りが常に後半（九州・沖縄）に当たり、そこだけ永久に更新されない
- 打ち切りが起きた回は `scraper/cutoff-report.json` に残り、scrape.yml が
  実行サマリに出しつつ ntfy で管理者へ通知する（毎回どこかを切っているなら開始時刻の見直しが要る）
- 1地本も取得できなかった場合は **events.json を更新しない**（空データで上書きしない）
- ⚠️ **push 前の rebase で自動生成ファイルを行単位で混ぜない**（2026-10-14 修正）。開始待ちの実行は「起動予約時点のコミット」で
  動くため、先に別の実行が push していると rebase になる。以前は `rebase -X theirs` の結果をそのまま push しており、events.json に
  同じイベントが二重に入ったり、別のイベントの項目が混ざったりした（重複ID 6件・内容の混ざり1件）。現在は rebase 後に
  自動生成ファイルを**このスクレイプが作った内容へ丸ごと戻し**（`git restore --source=$OURS`）、重複IDがあれば push しない。
  検疫の履歴（追記専用 JSONL）だけは両方の追記を残す
- 地本の一覧は `scraper/index.js` の **`PREF_TASKS`**（50件）。
  追加・削除したら `shared/scrapeDeadline.test.cjs` の件数チェックも直す
- ⚠️ **cron を変えたら `shared/scrapeDeadline.cjs` の `SLOTS` も直すこと**。
  テストが scrape.yml を読んでズレを検出する（以前は対応表がワークフロー内に手書きで二重管理だった）

### 公式サイトへのアクセスの決めごと（2026-11-23。`scraper/lib/accessPolicy.js`）
- **名乗る**: User-Agent は当サイト名と公開URL（`USER_AGENT`）。ブラウザのふりをしない（fetch のヘッダーも同じ値）
- ⚠️ **ボット検知を回避しない**: `playwright-extra`・`puppeteer-extra-plugin-stealth`・`navigator.webdriver` の書き換え・偽の sec-ch-ua・
  `--disable-blink-features=AutomationControlled` は 2026-11-23 に廃止した。戻さないこと（`shared/scraperAccess.test.cjs` が検出）。
  理由: 相手（防衛省）との信頼を損ね、検知されると突然まとめて取れなくなる。週1回の HP 更新監視は同じ Actions から名乗り付きの
  普通のブラウザで 322 ページを取得して失敗0件だった（2026-11-23）ので、偽装は不要と判断した
- ボット確認画面で取れない地本は**失敗として扱い前回データを引き継ぐ**（`keysNeedingCarryOver`）。運営画面の手動登録で補い、必要なら地本に相談する
- **軽くする**: ページ表示では画像・動画・フォント・CSS を読まない（`BLOCKED_RESOURCE_TYPES`。JavaScript は組み立てに要る地本があるので読む）。
  チラシの画像・PDF は `downloadFile()`（キャッシュ・条件付きGET）で取るので影響しない。Referer は「リンクを見つけた mod.go.jp」で実際の値
- **HP 更新監視（`check-source-updates.js`）の比べ方**は「見える文章＋リンク・画像・PDF の参照先」（`scraper/lib/sourceMonitor.js` の版 2）。
  以前は HTML 全体を比べ、毎回変わる埋め込み（スクリプトのトークン等）で 322 URL 中 320 URL が毎週「更新あり」になり、
  フルスクレイプを余計に起動していた。比べ方を変えたら `HASH_VERSION` を上げる（前回と版が違う回は基準値の作り直しにして、全件更新扱いにしない）

- 対象: 47 都道府県の自衛隊地本公式サイト
- 出力: `public/data/events.json`（`updatedAt` フィールド付き）
- カテゴリ標準値: `説明会` / `採用イベント` / `一般公開` / `艦艇公開` / `体験` / `演奏会` / `記念行事` / `広報活動` / `地域参加`
- `guessCategory()` / `guessTag()` は `scraper/parsers/utils.js` に集約
- 募集案内所・地域事務所のイベントは `public/data/offices.json` の全国314拠点URLをユニーク化して巡回する。関東は個別URL精度が高い `KANTO_OFFICE_URLS` を優先し、それ以外は `crawlNationwideOffices()` でHTML本文の日付イベントをOCRなしで抽出し、PDF/画像チラシ候補のみOCRへ回す。

### PDF/画像アセットの取得・キャッシュ方針（重複取得しない）

**すでに取得済みの PDF/画像は再取得・再 OCR しないこと。** OCR は Gemini API のクォータを消費するため、同一アセットの重複処理は厳禁。実装は `scraper/lib/assetCache.js` と `downloadFile()` に集約されており、新規パーサーや探索ロジックを追加する際もこのキャッシュ経路を必ず通すこと。

OCRの優先順は、無料ローカルOCR（**RapidOCR 日本語モデル → Tesseract**）を先に試し、次に無料枠の大きいAPI（Groq → OCR.space）、最後に Mistral / Gemini へフォールバックする（共通経路は `localOcrStructured`）。RapidOCR は `scraper/requirements-ocr.txt`（`rapidocr==3.10.0`）と `scraper/lib/rapidocr_cli.py` で GitHub Actions に導入済み。OCR.space は `OCR_SPACE_API_KEY` がある場合のみ使う。

**OCR 稼働確認（2026-10-13）で直したこと**（再発させないこと）:
- ⚠️ **RapidOCR は日本語モデル（PP-OCRv6 small / `lang=japan`）で動かす**。旧 `rapidocr-onnxruntime` は既定が中国語モデルで、
  かなを落として簡体字に化ける（「駐屯地」→「鞋屯地」、「保健センター」→「保健七一」）。本番の文字化けタイトルの主因だった。
  rapidocr 3.10.0 は使うモデル（PP-OCRv6 small の検出・認識＝日本語を含む多言語、方向分類）を **wheel に同梱**しており、
  ハッシュが一致する限りダウンロードしない（欠けた・壊れたときだけ modelscope.cn から取り直す）。scrape.yml の Actions cache はその保険
- ⚠️ Tesseract の起動チェックは**言語一覧（`tesseract --list-langs` に jpn）で判定**する。以前は埋め込みの PNG が CRC 破損しており、
  導入済みなのに毎回「利用不可」だった。実チラシ比較で RapidOCR(日本語) が全件で上回ったため、Tesseract は予備（2番手）
- ⚠️ **Tesseract は `spawn('tesseract', [...])` で直接呼ぶ**（`tesseractRecognize`。引数は配列・画像は標準入力）。
  `node-tesseract-ocr` はコマンド文字列をシェルで実行する作りで OSコマンドインジェクションの脆弱性（修正版なし）があり、2026-10-28 に外した。戻さないこと
- RapidOCR の `--check` はモデル置き場の全 `.onnx` を `default_models.yaml` の SHA256 と照合し、不一致は削除して失敗にする
  （rapidocr 3.10.0 は新しく取得したモデルを照合しないため。2026-10-28）。失敗理由は「RapidOCR: 利用不可（…）」に出る
- 旧パイプラインの結果のうち**誤読の痕跡（簡体字・不正タイトル）があるものだけ**、ローカルOCRで1回だけ読み直す
  （`scraper/lib/ocrRefresh.js`。1実行 `OCR_REFRESH_LIMIT`=20 件まで。API の画像OCRは呼ばない＝取得済みアセットの再OCR禁止を守る）
- LLM（段1〜3）は**プロバイダが答えなかったとき（429・障害）の null をキャッシュしない**。以前は 90 日固定され、その資料は読み直されなかった
- 段3再検査は、条件付きGETで 304 だった資料でも LLM キャッシュに無ければ本体を取り直して読む（以前は無言で何もしていなかった）
- OCR の経路ごとの成否は `scraper/ocr-stats.json` → `scripts/check-ocr-health.mjs`（`shared/ocrHealth.cjs`）が実行サマリへ出し、
  止まっている経路を `::warning::` にする（ジョブは落とさない）

- **キャッシュ実体**: `scraper/ocr-cache.json`（`.gitignore` 対象。self-hosted runner 上 + GitHub Actions cache で永続化）。キーはファイル実体の **SHA-256（`content_sha256`）**。
- **ダウンロード段階の重複回避**: `downloadFile(url)` は正規化 URL でキャッシュを引き、OCR 成功済みエントリがあれば `If-None-Match`(ETag) / `If-Modified-Since`(Last-Modified) で**条件付き GET** を発行。`304 Not Modified` ならファイル本体をダウンロードしない。
- **OCR 段階の重複回避**: OCR 関数は実行前に `assetCache.getByHash(hash)` を確認し、`result` が存在すれば**OCR API を呼ばずにキャッシュ結果を返す**。URL が変わっても中身（ハッシュ）が同じ PDF/画像は再 OCR されない。
- **TTL**: 90 日（`assetCache.js` の `TTL_DAYS`）。期限切れエントリは `load()` / `save()` 時に自動破棄。
- 新しくアセットを取得する処理を書く場合は、必ず `downloadFile()` → ハッシュ照合 → `assetCache` 経由とし、生の `fetch` で PDF/画像を毎回取得し直す実装を追加しないこと。

## LLM を挟んだ整形・検査（段1〜段3。2026-08-26 導入）

スクレイピング/OCR の途中に LLM を挟み、「資料に書かれていることだけを、規定の JSON で」取り出す。
**LLM は上乗せであって必須依存ではない**。APIキーが無い・全滅した場合も、従来の正規表現パイプラインだけで完動する。

実装: `shared/llmExtract.cjs`（純粋ロジック・テスト付き）/ `scraper/lib/llmClient.js`（API呼び出し）/ `scraper/lib/llmCache.js`（キャッシュ）

### 段1 LLM整形（`structureOcrText`）
ローカルOCR（Tesseract/RapidOCR）の生テキストは行が分断され、正規表現 `parseTextToEvent` では取りこぼしが多い。
先に LLM で規定スキーマへ整理し、駄目なら正規表現へ落とす。**LLM は「足す」だけで「引かない」**:
- LLM が使えない/失敗 → 従来どおり正規表現の結果を使う
- LLM がタイトルを取れなかった → 正規表現の結果を使う（今より悪くしない）
- LLM が日付を取れず正規表現が取れた → 日付だけ補う

### 段2 検査（`decideRecheck`。規則判定のみ・LLMを呼ばない）
全イベントを規定スキーマと突き合わせ、`ok` / `recheck` / `junk` を決める。
**再検査に回すのは「タイトル欄にタイトルでない値が入っている」場合と「開催日が取れていない」場合だけ。**
- `time`/`tag`/`deadline` のような**任意項目の書式ズレは再検査の理由にしない**（整形で直すもの）。
  ここを条件に入れると実測 179 件中 175 件が対象になり、再検査の上限を食い潰す（2026-08-26 に実測して修正）。
- 欠損の表し方は経路により `null`/`undefined`/`''` とばらつくため、`nullify()` で一本化してから判定する。
  空文字を「規定外の値」と誤判定しないこと。
- タイトル長の上限は **45文字**（`scripts/check-event-titles.mjs` の「極端に長い」と揃える）。

### 段3 再検査（一次ソース照合・LLM vision）
段2が `recheck` と判定し、かつ一次ソース（チラシ画像・PDF）を持つイベントだけ、その資料を読み直して抽出し直す。
- 取得は必ず `downloadFile()` 経由（＝assetCache の条件付きGETに乗るので重複DLしない）。304 のときはハッシュでキャッシュを引く
- **差異があれば再抽出を採用する**（一次ソースを直接見た結果なので照合済み扱い）。`verifiedBy: 'llm-recheck'` を付与
- **再抽出が null を返したフィールドは元の値を残さない**（裏付けの無い情報を消す）。
  結果として必須項目（タイトル・開催日）が埋まらなければ**公開しない＝検疫**へ回す
- 1実行あたりの上限は **30件**（`LLM_RECHECK_LIMIT`）。超過分は今回は手を触れず次回へ回す
- 結果は `data/events-llm-recheck.json`（公開サイトでは配信しない） に残し、scrape.yml が ntfy で管理者へ通知する

### 独自辞書（`shared/termDictionary.cjs`。2026-10-14 導入）
LLM（段1・段3）とイベント名の整形（`cleanEventTitle`）が**同じ辞書**を使い、実行ごとの表記・判断のブレを減らす。
- `MISREADINGS`（OCR の読み違い→正しい表記。自衛隧→自衛隊・鞋屯地→駐屯地・探用→採用・合和8年→令和8年 等）を
  `fixMisreadings` が直す（重なった読み違いも直るまで繰り返す）。`cleanEventTitle` と LLM 出力の `nullify` の両方が通す
- `TERMS`（正式な呼び方）・`CATEGORY_RULES`（guessCategory と同じ優先順のカテゴリの決め方）・`TITLE_EXAMPLES`（良い例・悪い例）・
  `NOT_TITLE_PARTS`（イベント名に含めない付記）を `buildGlossaryPrompt()` がプロンプトに入れる
- ⚠️ `MISREADINGS` には日本語で正しく使われる語を入れない（「合和」は年号の数字が続くときだけ直す）。足したらテストを足す
- ⚠️ 辞書を変えたら `DICTIONARY_VERSION` を上げる（`PROMPT_VERSION` に含まれ、古い指示の LLM キャッシュを使わなくなる）
- 辞書のイベント名の例は、整形ルールの結果と食い違わないことを `shared/termDictionary.test.cjs` が検査する

### LLM の使い方の決めごと
- **出力は必ず JSON**（Groq: `response_format: json_object` / Gemini: `responseMimeType: application/json`）。
  そのうえで **`normalizeLlmEvent` が規定外の値を捨てる**。モデルが規定を守ることに依存しない
- **資料に無い情報は必ず `null`**。推測で埋めさせない（埋めた値は「一次ソースに無い情報」＝誤情報）
- プロバイダは **Groq 優先 → Gemini フォールバック**（無料枠の大きい方を先に使う）。
  モデル廃止（404）は `OcrModelResolver` が候補の切り替えで追従する
- キャッシュは `scraper/llm-cache.json`（`.gitignore` 対象・Actions cache で永続化）。
  キーは 用途＋プロンプト版＋入力 の SHA-256。**プロンプトを変えたら `PROMPT_VERSION` を上げる**
- 環境変数: `GROQ_LLM_MODEL` / `GEMINI_LLM_MODEL`（任意・モデル固定）、`LLM_RECHECK_LIMIT`（既定30）

## イベントカード記述ルール（正準仕様）

イベントカード（`events.json` の各イベント）の**各フィールドの書式・記述ルールの単一の正準**。スクレイパー・手動入力（運営者ページ）・QAチェックはすべてこのルールに従う。実装は次に集約されており、**新しいパーサー・手動修正も必ずこの経路（モジュール）を通すこと**：
- `shared/titleQuality.cjs` … 全経路共通の整形/不正除外/年ズレ/重複（`cleanEventTitle`/`isJunkOrStubTitle`/`isStaleDatedEvent`/`dedupEvents`/`cleanPlaceText`/`applyVerifiedOverrides`）
- `shared/officeTitle.cjs` … 募集案内所イベント専用の整形/除外（`cleanOfficeTitle`/`officeIsJunk`/`cleanOfficePlace`/`stripTrailingCta`）
- `scraper/parsers/utils.js` … カテゴリ/タグ/曜日の判定（`guessCategory`/`guessTags`/`calcWeekday`）
- `shared/branch.cjs` … 陸海空の種別判定（`BRANCH_DEFS`/`matchesBranch`/`branchesOf`/`normalizeBranches`）

### フィールド一覧（スキーマ）

調達・入札資料は `shared/procurement.cjs` でURLと明確な見積文言を判定する。リンク探索・チラシ取得前に除外し、`isNonEventDocument` によって公開・前回値の持ち越し・アーカイブ・構造化データへの混入も防ぐ。タイトルに調達語がなくても掲載しない。

| フィールド | 必須 | 書式 / 標準値 | ルール |
|---|---|---|---|
| `id` | 自動 | ハッシュ | タイトル等から自動生成。全県横断で一意化（衝突時に接尾辞）。 |
| `pref` | ✓ | 地本キー（例 `tokyo`） | `SUPPORTED_PREFECTURES` のいずれか。 |
| `date` | ✓ | `YYYY-MM-DD` | 開催日（初日）。不正・欠落は除外。 |
| `endDate` | — | `YYYY-MM-DD` | 連日開催の最終日。`date` 以上のときのみ有効。 |
| `title` | ✓ | 下記「タイトル」参照 | イベント名。空・不正は除外。 |
| `place` | — | 会場名のみ | 事務所リスト・時間・住所の混入不可（下記）。 |
| `address` | — | 住所 | 任意。 |
| `time` | — | `HH:MM～HH:MM`（または `HH:MM`／`終日`） | 波ダッシュは `～` に統一。**不明なら空**（推測しない）。 |
| `category` | ✓ | 固定9値（下記） | `guessCategory()` で判定。9値以外は使わない。 |
| `tag` | — | 申込要否・属性（下記） | 主に1つ。 |
| `tags` | — | 属性タグの配列（下記） | **手動入力のみ**。`shared/tags.cjs` の8値だけ。絞り込みチップと対応。 |
| `branch` | — | `['ground'\|'maritime'\|'air']` | 陸海空の種別（下記）。**手動入力のみ保存**。スクレイプ品は持たず表示側で推定。 |
| `ageRequirement` | — | 対象（下記） | 「対象」欄。 |
| `deadline` | — | `M月D日（曜）` | 申込締切（例 `7月10日（金）`）。 |
| `url` | — | URL | 公式ページ/チラシ。個別のリンクが無いときは取得元ページ（内部用 `source_page`。公開データには出さない）。 |
| `notes` | — | 文字列 | 備考。 |
| `weekday`/`endWeekday` | 自動 | 曜日漢字 | 日付から `calcWeekday()` で自動。 |
| `source_type` | 自動 | `office_html`/`office_ocr`/`office_notice` 等 | 取得経路。 |
| `imageUrl` | — | URL | チラシ画像。 |
| `status` | 手動のみ | `draft`/`published`/`closed`/`cancelled` | 手動イベント（`manual-…`）のみ。スクレイプ品は持たない。 |
| `weatherLocation` | 自動 | `{latitude,longitude,label,accuracy}` | 天気予報用の座標。`writeOutput` 内で `scraper/lib/geocode.js`（国土地理院API）が付与。`accuracy`: `address`/`venue`/`municipality`/`prefecture`（手動入力は `manual`）。下記「天気予報」参照。 |

### タイトル（title）
**整形（`cleanEventTitle`）**: 以下を除去/修復してから採用する。
- 先頭: 「イベント情報」見出し、`#`/装飾記号、**更新バッジ「更新情報New/新着情報…」**、ページ番号残骸。
- 末尾: 「参加費無料」等の宣伝文句、絵文字、**波ダッシュ `～`**、**助詞断片（「○○の」等の途中切れ）**、空括弧。
- **会場連結**: 「○○！！ [会場名] ～」のように本文の後ろへ会場名が連結 → 会場語があるときのみ切り落とす（年号 `!! 2026` 等は誤爆させない）。
- **複数イベント連結**: 「A説明会in広島の B説明会inふくやまの …」→ 先頭イベントのみ残す（イベント語2回以上＋「の␣」連結時）。
- 案内所名のみのタイトルは「自衛隊説明会（○○）」に補完。

**中国語（簡体字）の扱い**: OCR が日本語の漢字を簡体字として誤読することがある
（実例: 「关山演习場」→ 正しくは「関山演習場」、「门司港」→「門司港」）。
**単純に弾くと正規のイベントごと消える**ため、`toJapaneseKanji` でまず日本語（新字体）へ直し、
それでも残る中国語だけを `hasForeignChinese` で不正とする。`cleanEventTitle` / `cleanPlaceText` /
`normalizeLlmEvent`（LLM出力）のすべてが変換を通る。
⚠️ 判定用の文字リストは**日本語で絶対に使わない字だけ**にすること。
大きな簡体字リストを手で並べて「潜・横・里・谷・条」等を混入させ、正規イベント67件を
誤除外する実装を一度作っている（2026-08-27）。迷ったら足さない。主役は変換表であって除外ではない。
⚠️ **変換表に日本語と同じ字（自己写像）を入れないこと**。何も起きないうえ、
「その字は対策済み」と誤解させる（テストが自己写像を検出して落とす）。
⚠️ 対応先が割れる字（`历`＝歴/暦、`发`＝発/髪）も入れない。誤変換になる。

**表記ゆれ（`normalizeJaText`）**: 半角カナ（`｢｣ﾊﾞ` 等）を全角へ、日本語以外の
中点（`·` U+00B7・`•`）を `・` へ揃える。`cleanEventTitle` / `cleanPlaceText` が通す。
⚠️ **文字列全体に NFKC をかけないこと**。全角の記号・英数字まで巻き込み
「（）」→「()」のように出典の表記を壊す。半角カナの連なりだけに限定する。

**付記の除去（2026-10-14）**: ファイル形式・サイズ（「（PDF：600KB）」「[PDF」「(600KB)」）、「（別ウィンドウで開きます）」「（外部リンク）」「【詳細はこちら】」、
見出しのラベル「［イベント］」「【お知らせ】」は `cleanEventTitle` が取り除く。ダウンロード案内・ファイル名だけ・時間だけの行（「受付時間 9:00～」）は除外。
**告知文の形のタイトル（2026-10-15）**: 「「○○(秋田市)」に自衛隊ブース出展します」→「○○（自衛隊ブース出展）」、「別府市で「△△」を行います。」→「△△」、
「○○は開催予定です」→「○○」のように、告知の文をイベント名の形に直す（`splitAnnouncementTitle`）。取り出した会場（かっこ内の市町村・道の駅、「にて」の前など）は
`cleanEventTitleWithPlace` が返し、writeOutput が**会場欄が空のときだけ**入れる（秋田のカレンダーは会場欄が無い）。
「申込みは終了しました。」「場合があります。」で終わる注意書きは除外。ID は元のタイトルから作るため、整形で ID は変わらない。

**除外（`isJunkOrStubTitle`＝中身なし/不正）**: 郵便番号・電話・住所混入、申込/リンク案内、様式・受験案内断片、ラベル行（「主催:」等）、OCR文字化け、部隊名のみ（種別なし）、助詞終わり、スタブ「○○地本イベント」、日本語がほぼ無い断片 等。

**年ズレ（`isStaleDatedEvent`）**: タイトル/URL の西暦がイベント年より古い再登録を除外。

**重複（`dedupEvents`）**: 同一地本・同日で、名称一致 or 一方が他方を包含（**8文字以上**）し、場所が両立（どちらか空/一致/包含）する場合のみ統合。**場所が異なる同名イベントは別物として残す**。情報量の多い方を残す。

**募集案内所イベント（`source_type` が `office*`）**: 上記に加え `shared/officeTitle.cjs` で過去実績・制度説明・お知らせ・ナビメニュー塊・カレンダー塊・メール/住所/電話混入を除外し、末尾の誘導文言を除去する。

### 場所（place）
会場名のみ。地本の部署名だけ（「募集課」「援護課」「広報室」）も空にする（`cleanPlaceText`。前回値の保護でも戻さない＝`eventRegression` の `isRejectedPlace`）。「A事務所・B事務所 ほか1拠点」等の巡回元事務所リストは**空にする**（誤った場所より空欄が良い）。Markdown表のパイプ残骸を除去。`cleanPlaceText`/`cleanOfficePlace`。

### カテゴリ（category）— 固定9値
`説明会` / `採用イベント` / `一般公開` / `艦艇公開` / `体験` / `演奏会` / `記念行事` / `広報活動` / `地域参加`。`guessCategory()` で判定し、**9値以外は使わない**。判定不能は `広報活動`。

### タグ（tag）
申込要否・属性。**定義と判定は `shared/tags.cjs` に集約**（スクレイパーの `guessTags()` とフロントの絞り込みチップが同じ定義を使う）。値は `入場無料`/`要予約`/`オンライン`/`家族向け`/`学生向け`/`抽選`/`個別`/`OB・OG`。手動入力の申込要否は `要予約`/`予約不要`/`事前申込制`/`入場無料`/`要問合せ`。
⚠️ パターンを `scraper/parsers/utils.js` や `FilterBar.jsx` に直接書かないこと。以前は二重管理で、スクレイパーだけが付ける `個別` に絞り込みチップが無かった（2026-08-29 に一本化）。

**明示タグ（`tags`）と文面推定の関係**（2026-08-30 導入）:
- `tag` は**申込要否1つ**（要予約/予約不要/事前申込制/入場無料/要問合せ）。運営画面のセレクト。
- `tags` は**属性タグの配列**（絞り込みチップと同じ8値）。運営画面のチップで複数選択でき、`normalizeTags` が既知IDだけに正規化する。
- `matchesTag` は **①明示タグ（`tags` ＋ `tag` が属性タグと同値のとき）→ ②タイトル・備考・`tag` の文面推定** の順で判定する。
  スクレイプ品は主タグ1つしか持たないため②を残している。運営が確実に絞り込みへ出したいときは `tags` を使う。
- スクレイパーは `tags` を書かない（`tag` のみ）。手動入力の意思とスクレイプの推定を混ぜないため。

### 種別（branch）— 陸上 / 海上 / 航空
判定は **`shared/branch.cjs` に集約**（フロントの絞り込み・運営テンプレ・管理API で共有）。

- **値**: `ground`（陸上）/ `maritime`（海上）/ `air`（航空）の配列。合同開催があるため複数可。
- **手動入力（運営）が最優先**: `branch` が入っていれば推定しない（人が入れた値を機械が上書きしない）。
  運営画面の「自衛隊の種別（複数選択可）」で入力。未選択なら**フィールド自体を保存しない**。
- **スクレイプ品は `branch` を持たない**。表示時に `title`/`place`/`notes`/`category` から推定する:
  1. `strong`（`陸上自衛隊`・`駐屯地`・`護衛艦`・`航空自衛隊`・`航空祭` 等の明示語）に当たればそれ
  2. どの種別の `strong` も無いときだけ `weak`（`岸壁`・`戦闘機` 等の施設・装備語）で補う
     ※「基地」は海自（舞鶴基地）と空自（入間基地）の両方が使うので単独では決め手にしない
- **判定できないイベントは種別なし**（実測で全179件中145件）。種別で絞ると出てこない。
  **推測で振り分けない**方針（誤った断定より「出ない」を選ぶ）。運営が手動で `branch` を入れれば出る。
- 新種の語を足すときは `shared/branch.cjs` の `BRANCH_DEFS` に追加し、`shared/branch.test.cjs` に
  テストを足す（`npm test`）。**日本語の一般語を拾わないか実データで必ず確認すること**
  （2026-08-26 に中国語ブロックリストで同種の誤爆事故あり）。

### 時間（time）・対象（ageRequirement）・締切（deadline）
- `time`: `HH:MM～HH:MM`（波ダッシュは `～`）。終日開催は `終日`。**不明なら空**（推測で埋めない）。
- `ageRequirement`: 定型 `18歳以上33歳未満`/`高校生以上`/`中学生以上`/`小学生以上`/`15歳以上17歳未満（高等工科学校）`/`一般（どなたでも）`/`ご家族向け` 等（`AGE_OPTIONS`）。自由入力も可。
- `deadline`: `M月D日（曜）` 形式（`toDeadlineStr` と同形式）。

### 必須・検証・寿命
- `date` と `title` は必須（欠落/空は除外）。`endDate` は `date` 以上のときのみ有効。
- 終了後も **7日間は「終了済み」として表示**（`ENDED_KEEP_DAYS`）。お気に入り登録分は常時表示。
  地本サイトが開催後すぐに記事を消しても、前回公開していた終了直後のイベントは `carryOverRecentlyEnded`（`shared/eventRegression.cjs`）が
  終了後7日まで引き継ぐ（2026-12-06。以前は翌朝に一覧・お気に入りから消え、個別ページが404になっていた）。現行の公開基準を満たすもの・
  今回のデータに同じ地本・同日・同名が無いもの・今回のスクレイプで取れていないもの（取れたうえで段3・検疫・重複統合で外したものは戻さない）だけ。未終了のイベントは対象外（公式が消した理由が中止の可能性があるため）
- OCR系（`office_ocr` 等）は**一次ソース（チラシ実物）照合が必須**。確定修正は `VERIFIED_OVERRIDES` に登録（events.json 直接修正は OCR キャッシュで再発する）。
- 新種の不正パターンを見つけたら `shared/titleQuality.cjs` にルール追加＋`shared/titleQuality.test.cjs` にテストを足し、`npm test` で検証する。

## 運営方針：データ反映の必須フロー

イベントデータは必ず次の順で処理する。**文字の整形を飛ばしてサイトカードに反映することは禁止。**

```
1. スクレイピング（定期 or 手動）
       ↓
1.5 段1 LLM整形（OCRテキスト） … scraper/lib/llmClient.js
       ↓
2. 文字の整形【必須】 … shared/titleQuality.cjs
   - applyVerifiedOverrides（チラシ照合済み修正）
   - cleanEventTitle / cleanPlaceText（ゴミ除去・補完）
   - isJunkOrStubTitle / isStaleDatedEvent（不正・年ズレ除外）
   - dedupEvents（重複統合）
   ※ writeOutput が自動適用する。手動で events.json を触る場合も
     必ず同じ titleQuality パイプラインを通すこと
       ↓
2.5 段2 検査（規則・無料） → 段3 再検査（一次ソース・LLM）
    タイトル欄にタイトルでない値／開催日が取れていないものだけチラシ実物で読み直す
       ↓
3. 品質チェック … scripts/check-event-titles.mjs（CI でも自動実行）
       ↓
4. サイトカードへ反映（commit → 自動デプロイ）
```

- 過去に「整形なし反映」でイベント名が住所・部隊名のみ・リンク文言になる事故が繰り返し発生している。新しい取得経路・パーサーを追加するときも、必ず writeOutput（＝titleQuality適用後）を通る経路にすること。
- 古いコミットでチェックアウトされた定期実行が旧ルールで出力することがある。スクレイプ後の確認時はデータの生成元コミット（`gh run view <id> --json headSha`）も確認する。

## スクレイプ後の品質チェック（必須）

スクレイピング実行後（手動・定期問わず）は、**必ずイベント名の全件チェックを行う**こと。

### 手順
1. **機械チェック**: `node scripts/check-event-titles.mjs` を実行（CI でも自動実行され、要確認項目があれば ntfy で管理者に通知される）
2. **全件目視**: `public/data/events.json` の全イベント名を地本ごとに一覧出力し、以下の観点で確認する
   - **住所・案内文の混入**: 「〒」「お問合せ」「申し込みはこちら」「詳細はチラシ参照」等がタイトル化していないか
   - **スタブ**: 「自衛隊○○地本イベント」のような中身のない名前になっていないか
   - **断片・残骸**: 様式の項目（「期及び定員」等）、先頭の記号（#・&・★・NEW日付）、意味不明の文字列になっていないか
   - **年ズレ**: タイトルや URL に過去年（例: 2024）があるのにイベント日付が現在年になっていないか（サイトに残る過去イベント一覧の誤再登録）
   - **重複**: 同一地本・同日に同名イベントが二重登録されていないか（※場所違いの同名イベントは正規。`-off-`/`-office-` の二重巡回に注意）
   - **表記ゆれ**: 同じイベントが微妙に違う名前で複数登録されていないか

### イベントデータを修正する際の必須手順（実物照合）
**イベントの名称・日付・場所を修正・削除する際は、必ず一次ソース（チラシ実物・掲載ページ）と照合してから行うこと。** URLのファイル名やパターンだけを根拠に修正しない（例: ファイル名の年スタンプだけで過去イベントと断定せず、チラシ内の年号「令和X年/20XX」を目視確認する）。OCR経由のイベント（`source_type: office_ocr`、岩手等のPDF系地本）は誤読リスクが特に高い:
1. イベントの `url` / `imageUrl` からチラシを取得（画像はそのまま、PDFは `pdf-parse` v2 の `PDFParse#getScreenshot({first:1})` でPNG化）
2. 画像を目視し、登録データ（タイトル・日付・年号・場所・複数日開催）と突き合わせる
3. 典型的なOCR誤り: 脱字（「てんりゅう」→「てんゆう」）、チラシ最上部の部隊名だけ拾う（「海上自衛隊」のみ等）、名称後半の欠落、ファイル名からの場所誤推定、複数日開催の終了日漏れ
4. ⚠️ **茨城地本のイベントは、防衛省など公式の情報だけを根拠に取得・修正する**（会場・報道・まとめサイト等の第三者のサイトを根拠にしない。
   2026-11-27 運営の指示）。地本ページが Cloudflare の確認画面で読めないときも回避せず、防衛省の他のページ（募集案内所のチラシ等）との突き合わせで直す。
   茨城のパーサーは「12月19日（日）」のように**今年のその日がまだ先なのに曜日だけ翌年に合う**ときは、曜日の書き間違いとして今年にする
   （2026-12-19 は土曜。2027-12-19 と読んでいた。同じ演奏会の募集案内所のチラシは 2026-12-19。`scraper/parsers/ibaraki.js`）

### ⚠️ events.json の直接修正は再発する（必ずオーバーライドに登録）
OCRキャッシュ（ocr-cache.json）は誤ったタイトルを保持し続けるため、**events.json を直接修正しても次のスクレイプで同じ誤りが再生成される**（2026-06-12に実際に再発）。チラシ照合で確定した修正は `shared/titleQuality.cjs` の **`VERIFIED_OVERRIDES`** に登録すること（URLの固有部分＋必要なら日付でマッチ → writeOutput が毎回適用）。同じPDF URLを複数イベントが誤共有することがあるため、タイトル書き換えは日付スコープを推奨。

### 防御の仕組み（titleQuality）
- イベント名の整形・不正判定・年ズレ判定・重複統合は **`shared/titleQuality.cjs` に集約**されている（`cleanEventTitle` / `isJunkOrStubTitle` / `isStaleDatedEvent` / `dedupEvents`）
- タイトルは複数経路（HTMLパーサー / OCR / 事務所巡回 / 前回データ維持）で生成されるため、**個別パーサーではなく `writeOutput` の最終フィルタで経路非依存に防御**する設計
- **新種の不正パターンを見つけたら `titleQuality.cjs` に追加し、`shared/titleQuality.test.cjs` にテストケースを足す**（`npm test` で検証）
- 既存 `events.json` の汚染は再スクレイプを待たず、titleQuality を使ったスクリプトで直接クリーンアップ → `node scripts/generate-events-html.mjs` → commit/push で即デプロイできる（deploy.yml が public/ 変更で自動発火）

### イベントデータの非退行原則（2026-09-23 導入・恒久ルール）
2026-09-23 の事故（山梨 3→0 件・東京「宇都宮/習志野駐屯地見学」の time 消失・埼玉「入間航空祭/音楽まつり」の
締切・年齢条件消失・愛知の会場/対象消失。全国 246→219 件でも「半減」未満のため CI を通過）の再発防止。

- **同一イベントで前回取得済みの重要情報を、次回の抽出失敗だけを理由に空値で上書きしない**（absence is not deletion）。
  - `shared/eventRegression.cjs` の `mergeNonRegressiveEvent` を `writeOutput` の「整形・除外・検疫・重複統合の後、status 導出の前」に適用。
  - 対象: time / place / address / notes（完全に空のときだけ）/ ageRequirement / deadline＋deadlineDate（組で）/ weatherLocation（会場が同じときだけ）。
  - 同一判定は厳格（id・pref・開催日が一致 かつ 同じ公式URL か正規化タイトル一致）。中止・終了済み・「時間未定/締切なし/年齢不問」等の明示的な削除には戻さない。
  - OCR の文字落ち（「横須賀基地」→「横賀基地」）は前回値へ戻す（`restored_degraded`）。
- **前回未終了イベントが存在する地本が突然0件になった場合、正常と確認できなければそのまま公開しない**。
  `writeOutput` が前回の未終了イベントを引き継ぎ（`carryOverVanishedPrefs`）、`scraper/regression-report.json` に記録する。
- 募集案内所イベントの前回データ維持は「その情報源（ページ/チラシURL）を今回読み直したか」で判定する（`revisitedSources`）。
  以前の「地本HQを探索したか」だけの判定では、全国巡回が時間切れで届かなかった地本のイベントが丸ごと消えた。
- パーサーの成功は「HTTP 200」ではなく内容で判定する。本文に今日以降の日付が複数あるのに 0 件なら
  **パーサー失敗**として前回データを維持する（`shared/parserHealth.cjs` / `assertParseHealthy`）。
- 地本本体のチラシ OCR 補完は、重い募集案内所巡回より**先に**行う（巡回で時間を使い切った回に全地本の補完が見送られていた）。
- CI（`check-data-quality.mjs`）は前回 events.json 全体と比較し、次をエラー（コミット・デプロイ停止）にする:
  地本の未終了イベント 前回2件以上→0件 / 前回5件以上→4割未満、同一 id の重要項目の消失（抽出失敗と判定されるもの）、
  同じ地本で原因不明の消失3件以上かつ3割以上、全国総数35%以上減（20%以上は警告）。ログは `[pref:id] 項目 が消失: "前" -> "後"` 形式。
- 構造化データ（JSON-LD Event）は公開より厳しく、`isEligibleForStructuredEvent`（titleQuality.cjs）を満たすものだけ出力する。

### 非イベントの混入防止（2026-09-23 追加）
- `isJunkOrStubTitle`: 誘導ボタン文言（詳しくみる／詳細はこちら 等）、サイト規約（コンテンツ利用について／利用規約 等）、
  本文断片（（14:00受付終了）等）、募集告知（募集中 【○○】募集）、採用案内冊子（OCR 崩れ「探用案内」含む）。
- `isNonEventDocument`: 福利厚生・待遇・給与等の資料、求人企業向け案内、放送の音声ファイル（.wav 等）。
  タイトルに明確なイベント語（説明会・見学 等）があれば救済（「福利厚生説明会」は公開）。該当は検疫へ。
- `suspiciousFutureDate`: OCR 由来で開催年の裏付けが無い1年以上先は警告、2年以上先・ファイル名に開催年より前の年がある場合は検疫。
- **合格者発表・試験結果**（2026-10-13 追加）: `shared/examResult.cjs`。URL の `goukaku` 系ディレクトリ・ファイル名と、
  タイトルの「合格者」「合格発表」「採用候補者名簿」「試験結果」等（OCR の読み違い「合拔」も）で判定する。
  **リンク探索・チラシ取得の前に除外**（OCR を使わない）し、`writeOutput` では検疫せずに落とす。`isNonEventDocument` にも含めるので
  前回値の持ち越し・アーカイブ・構造化データにも入らない。既にアーカイブに入っていた分も退避時に外す。
  「合格者説明会」「入隊予定者激励会」など参加するイベントは残す（`shared/examResult.test.cjs`）。
- **募集案内所ページの過去の活動報告**（2026-10-14 の一次ソース照合で発見）: 神奈川・相模原地域事務所のページの
  「「さがみ野ひばり祭」に参加（12/1）」のような**見出しだけ**を見てイベントとし、続く本文「…出展してきました」（令和6年の記事）を
  見ていなかったため、36件を今年の予定として誤掲載していた。`scraper/lib/officeHtmlContext.js` の
  `isReportBlock`（見出しの直後の本文に「実施しました／参加しました／大盛況」等）と `weekdayConflict`（本文の「12月21日(土)」と
  決めた日付の曜日が食い違う＝年の取り違え）で除外する。「受付は終了しました」「お待ちしております」は告知なので除外しない
- **採用試験の日程**（「防衛医科大学校学生採用第1次試験」）も `shared/examResult.cjs` で除外（試験の説明会・対策講座は残す）。
  **サイト内リンクの文言**（「自衛官募集ホームページ <自衛官募集X」。2027-01-28 として17地本に掲載されていた）は `isJunkOrStubTitle`
- **資料の種類だけのタイトル**（「リーフレット」「パンフレット」）は `isJunkOrStubTitle`、**採用案内の資料**（URL の `saiyouanai`）は
  `isNonEventDocument`（2026-11-27。東京「リーフレット」が採用案内PDFの最終合格発表日 2027-01-28 で公開され、Event 構造化データまで出ていた。一次ソースで確認）
- **予備自衛官補の招集教育訓練日程**（`isNonEventDocument`）・**隊員の募集告知**（「（任期制自衛官）】募集」「一般曹候補生募集」。
  参加者募集のイベントは残す）も非イベント
- **募集種目名だけのチラシ**（2026-12-05 愛媛。「高等工科学校生徒」＝受験案内、「自衛隊奨学生」＝学資金貸与の受付期間。チラシ実物で確認）は
  `isJunkOrStubTitle`。**催しの内容を「／」で並べた一覧**（「自衛隊コーナー トラックの展示/ 制服試着体験/ パネル展示」）は `isSuspiciousTitle`
  で検疫（区切りの後が数字＝日付の「12/5・12/6」は数えない）。愛媛の該当ページはボット確認画面（403）で照合できないため、削除せず検疫にしている
- **申込・料金の表示だけのタイトル**（「《要事前予約」「事前申込制」「予約不要」「入場無料」）は `isJunkOrStubTitle`。
  **休園日・休館日・定休日の日付**（「休園日 12月29日～1月1日」。範囲の後ろ側も）は開催日にしない（`scraper/lib/ocrDate.js` の `isClosedDayContext`）。
  2026-12-06 鹿児島: 10月のハロウィンフェスタのチラシ（`20261024-25halloweenfes.jpg`）が「《要事前予約」・12/29 のイベントとして2か月公開されていた（チラシ実物で確認）
- **旧OCRの読み違い**（中国語モデルが日本語にもある別の字へ誤読: 自衛隧・陵上自衛・合和8年・予偏・搭秉）は簡体字ではないため
  `scraper/lib/ocrRefresh.js` の `MISREAD_RE` で検出し、ローカルOCRで読み直す対象にする
- **案内所の一覧の行・会場名つきのタイトル**（2026-12-06 チラシ実物で確認）: 栃木の「かぬまっこ にこにこフェスタ2026 鹿沼市情報センター（鹿沼市） 宇都宮募集案内所」は
  イベント名・会場・掲載元の案内所名を1行にしたもの。秋田のカレンダー「あきた芸術劇場ミルハス「…演奏会2027in秋田」」は会場名＋かぎかっこ。
  どちらも `splitAnnouncementTitle` がイベント名と会場に分ける（案内所名は捨てる）。**チケット・整理券の入手方法のお知らせ**（愛媛。配布日が開催日になっていた）は
  `isJunkOrStubTitle`。重複統合（`dedupEvents`）は残す側に無い開催時間・終了日などを消える側から補う（`fillMissingFrom`。値がある項目は書き換えない）
- **2026-12-07 全件の一次ソース照合**（チラシ・PDF 実物で確認）: 採用試験の案内・日程表（「試験案内」「種 目 試 験 日」「まだまだ間に合う」）、
  隊員の募集告知（「【○○】募集」）、受付の案内文（「来所が難しい方…」）、工事・休業のお知らせは `isJunkOrStubTitle`。
  OCR の重なり（「合同合同」・会場名の二重「香住文化会館文化会館」）は `cleanEventTitle`／`cleanPlaceText` が直す。
  **イベントではない資料・重複と確定したものは `VERIFIED_OVERRIDES` に `drop: true`** で登録する（writeOutput が公開せず、
  `isCountableEvent` も数えない＝前回データの引き継ぎ・消失検査の対象外）。題名だけで当てる drop は、直した後の名前に当たらないよう
  `titleEquals` で絞ること（次の回は直した名前が前回データとして来る）
- ⚠️ **神奈川の募集案内所チラシ**（2026-12-07。HQ のイベントページが10月から更新されず0件になっていた）: チラシのファイル名が
  「R8.12.7」のような**掲載日**のため、以前は過去日扱いで捨てていた。ファイル名の日付は掲載日として扱い、60日以内なら OCR に回す
  （`shared/flyerFileDate.cjs`）。照合済みの6件は `data/verified-events.json` に登録
- **junk / 非イベントのルールを足すときは `titleQuality.cjs`・`titleQuality.test.cjs`・本書（CLAUDE.md）を同時に更新する**。
  正規タイトル（県民の日・つばめのチカラ・100円商店街・トラックの日・女子会イベント・防災フェア）が通ることをテストで確認済み。
- 検疫の履歴は `data/events-quarantine-history.jsonl`（追記専用・1行1レコード・quarantined/released）に残る。
  ※ リポジトリは公開のため、data/ 配下も GitHub 上では誰でも読める（公開サイトから配信しないだけ）。

### 検疫（quarantine）— 新種のゴミを公開前に止める仕組み（2026-07-03 導入）
既知ルール（isJunkOrStubTitle）をすり抜ける**新種のゴミパターンがルール追加まで公開され続けた事故**
（岩手: 艦艇公開ページの表の行「乗艦受付時刻」等が3日間公開）の再発防止。**安全側デフォルト＝疑わしきは公開しない**。

- `isSuspiciousTitle`（titleQuality.cjs）: イベント語（説明会/見学/体験/まつり等）を含まず、かつ
  非イベント兆候（ラベル語終わり・組織名のみ・装備スペック・述語断片・様式行）があるタイトルを「疑わしい」と判定
- `writeOutput`: 疑わしいイベントは events.json に**載せず** `data/events-quarantine.json` へ隔離（公開サイトでは配信しない）
  （毎回全置換。ルール追加や承認で解消すると次回から自動的に消える）
- `scrape.yml`「検疫レポート」ステップ: 検疫が発生したら ntfy で管理者へタイトル一覧を通知＋Summary に件数
- **検疫されたのが正規イベントだった場合**: `titleQuality.cjs` の **`APPROVED_TITLES`** に部分一致パターンを
  追加すると次回スクレイプから公開される（正式名へ修正する場合は `VERIFIED_OVERRIDES` を使う）
- 誤検疫を最小化するため判定は保守的（イベント語があれば検疫しない）。検知漏れは従来どおり
  isJunkOrStubTitle へのルール追加で対応し、テストを `titleQuality.test.cjs` に足す

## イベントの変更・中止管理（2026-10-13 導入）

運営が「中止・延期・受付終了・日時変更・会場変更・内容変更・重要なお知らせ」を登録し、利用者へ表示・通知する。
**純粋ロジックは `shared/eventChanges.cjs`**（管理API・公開API・画面で共有。`shared/eventChanges.test.cjs`）。

- **開催状況（`status`）と変更履歴（`changes`）を分ける**。
  - `status`: `published`（開催予定）/ `closed`（受付終了）/ `cancelled`（中止）/ `postponed`（延期）/ `draft`（手動のみ）
  - `changes[]`: `{id, type, reason, before, after, public, notify, evidence, confirmed, at, by, notifiedAt?}`（新しい順・最大30件）
  - 「日時変更」は開催状況ではない（新しい日時で開催予定のまま）。種別ごとに連動する status は `CHANGE_TYPES` が唯一の出どころ
- 受付終了の自動判定（`detectClosedText`）は「定員になり次第受付終了」「なくなり次第終了」のような**予告を終了にしない**（2026-11-27 修正）。
  closed は前回状態を引き継ぐ（`mergeStatus`）が、前回の理由が「受付終了告知」で、その根拠の文（`statusEvidence`）を今の規則で判定し直すと
  終了でないときは引き継がない（規則を直せば誤判定も直る。2026-11-27 愛知「公務員合同説明会」: 申込フォームは受付中だった）。締切日経過は従来どおり引き継ぐ
- ⚠️ **`postponed` は運営の登録でのみ付く**。自動判定（`deriveStatus`）は延期を出さない（「延期の場合あり」等で延期扱いにしない）。
  中止も確定語だけで判定し、根拠（`statusEvidence`＝本文の抜き出し）と確信度（`statusConfidence`）を events.json に残す。
  運営画面で根拠を確認し、誤りなら「開催予定に戻す」を登録する
- 保存先: 手動イベントは本体（`manual:events`）、**自動収集イベントは上書き（`manual:overrides`）**。上書きは表示時に適用されるので
  **スクレイプでは消えない**。⚠️ `/api/admin/overrides` の内容保存・取り消しは `status`/`changes`/FAQ 等（`MANAGED_KEYS`）を**引き継ぐ**こと
  （落とすと表示を直しただけで中止設定が消える）
- API: `/api/admin/event-changes`（GET/POST/PATCH/DELETE）。権限は手動=`event:update`・自動収集=`event:override`、
  「開催予定に戻す」は公開権限も必要。所属は `api/_eventScope.js` がサーバー側で解決（IDOR対策）。全操作を `writeAudit`
- 公開: `/api/manual-events` は `public:true` の記録だけを `publicChanges()` の形（根拠・操作者なし）で返す
- 通知: **公開する・通知対象の種別・一次情報の根拠＋確認済み**がそろったときだけ。同じイベント・同じ文面は24時間に1回まで
  （`push:change-sent:*`）。宛先は「お気に入りの変更・中止を通知」をオンにした端末だけ（下記）
- **見守り（watch）**: お気に入りは端末内にしか無いため、利用者が設定でオンにしたとき（既定オフ）だけ `/api/watch` に
  push の endpoint とお気に入りのイベントID（最大100件）を送る（`src/hooks/useFavoriteWatch.js`）。
  Redis: `push:watch:<eventId>`（endpoint の集合）/ `push:watching:<sha256(endpoint)>`（差し替え用）。180日で失効、購読解除で削除。
  プライバシーポリシーに記載済み（`LEGAL_VERSION` 2026-10-13）
- 構造化データ: 中止は `EventCancelled`、延期は `EventPostponed`（`scripts/generate-events-html.mjs`）
- 既知の制約: 自動収集イベントの ID はタイトル・日付から作るため、地本サイト側で名称・日付が変わると ID が変わり、
  旧 ID の上書き（中止設定等）は表示されなくなる（運営画面で新しいイベントに登録し直す）。
  取得経路の違い・表記ゆれだけなら前回の ID を引き継ぐ（`shared/eventIdContinuity.cjs`）

## イベント別 FAQ・参加準備ガイド（2026-10-13 導入）

純粋ロジックは **`shared/eventGuide.cjs`**（`shared/eventGuide.test.cjs`）。API は `/api/admin/event-guides`（GET/PUT）。
保存先・権限・監査は「変更・中止管理」と同じ（手動=本体 / 自動収集=上書き。`MANAGED_KEYS` で上書き保存・取り消し時も残す）。

- FAQ: `faq: [{id, q, a, public}]`（最大20件・並びは配列順・質問120字／回答600字）。非公開は運営画面だけに残る
- ガイド: `guide: {<項目ID>: {state, text}}`。項目は `GUIDE_ITEMS`（事前申込・参加費・年齢制限・持ち物・推奨服装・駐車場・
  雨天時・写真撮影・身分証明書・その他）。状態は `unknown`（未確認＝公開しない・既定）/ `na`（該当なし）/ `confirmed`（本文を公開）
- ⚠️ **未確認・未入力を推測で埋めない**。公開画面は確認済み・該当なしの項目だけを出し、「記載のない項目は公式ページで確認」と添える
- 公開API（`/api/manual-events`）は `toPublicRecord()` で公開分だけの配列形（`faq:[{id,q,a}]`・`guide:[{id,label,state,text}]`）にして返す
- 新規登録時はイベントと一緒に `/api/admin/events` POST へ送る。既存イベントは編集画面の「FAQ・参加準備ガイドを保存」で個別保存
- 削除・終了: 手動イベントは削除時に一緒に消える。自動収集イベントは公開データから外れると表示されなくなり、
  上書きレコードは運営が取り消すまで残る（同じIDで再掲載された場合に備える）

## イベント別閲覧数（2026-10-13 導入）

純粋ロジックは **`shared/viewStats.cjs`**。計測は `POST /api/view`（公開）、閲覧は `GET /api/admin/view-stats`（運営）。
数えるのは「イベント詳細が開かれた回数」（**ユニーク人数ではない**）。日付の区切りは JST。

- Redis: `views:total`（hash・累計・失効なし）/ `views:d:<YYYY-MM-DD>`（hash・日別・40日で失効）/
  `views:seen:<hash>`（重複防止・30分）。1回の計測は SET NX＋HINCRBY×2＋EXPIRE（＋レート制限）
- 重複防止: 画面はイベントIDが変わったときだけ送る（再描画・状態更新・自動更新で送らない）＋同じタブで30分以内は送らない
  （sessionStorage `jsdf-viewed`）。サーバーは同じ通信元×UA×イベントを30分に1回（IP は保存せずハッシュのみ。
  ソルトは `VIEW_HASH_SALT`、未設定なら KV トークン）
- 数えないもの: ボットの UA・`navigator.webdriver`・運営者ログイン中・Origin なし／`Sec-Fetch-Site` が same-origin 以外・
  存在しないイベントID・下書き・画面側の重複回避接尾辞（`~2`）付きID。拒否は 202 で黙って捨てる（監査ログを汚さない）
- 運営側は担当範囲（`canManageScope`）のイベントだけを返す。権限は `event:update`／`event:override`／`audit:read`。
  統計を書き換える API は無い（計測API以外から変更不可）
- イベントIDが変わらない限り、スクレイプ・再デプロイで履歴は消えない（Redis に保存）

## イベント画像（2026-10-13 枠のみ用意・現在は非表示）

詳細画面に「画像」欄があり、現在は **「（現在準備中）」だけ**を表示する。判定は **`shared/eventImages.cjs`**（`decideImageDisplay`）、画面は `src/components/EventImages.jsx`。

- 理由: 地本サイトは政府標準利用規約2.0／公共データ利用規約1.0（出典を書けば転載・加工可）だが、**シンボルマーク・ロゴ・キャラクターは対象外**、
  写真の人物（肖像権）・タレント等の**第三者の権利は利用者が許諾を取る必要がある**。チラシにはこれらがほぼ必ず入るため、自動収集した画像は出さない
- **運営画面では画像を登録できる**（2026-10-13）: `/api/admin/images`（`api/admin/_images.js`）＋ `src/components/EventImagesPanel.jsx`。
  ブラウザで縮小・JPEG 再圧縮（最大1600px・600KB。位置情報等のメタデータも消える）→ 先頭バイトで形式を検査 → Redis `img:<id>` に保存、
  一覧はイベント本体／上書きの `images`（`MANAGED_KEYS` で上書き保存・取り消しでも残す）。1イベント6枚まで・出典必須・権利確認／公開許可のチェック。
  権限・所属・監査は FAQ と同じ（手動=`event:update`・自動収集=`event:override`）。イベント削除時は画像データも消す
- ⚠️ **公開APIは `images`/`imagesHidden` を返さない**（`api/manual-events.js`）。表示を始めるときは `EVENT_IMAGES_ENABLED` を `true` にし、
  公開用の画像配信API（`/api/image?id=`）を足す（関数数の上限に注意）。**権利確認済み・公開許可・出典ありの画像だけ**が出る（`normalizeImages`）
- ⚠️ スクレイパーの `imageUrl`（チラシ実物）は使わない。出典は「出典：自衛隊○○地方協力本部ホームページ（URL）」、加工したら「（加工して作成）」を必ず添える

## 会場の広さくらべ・滑走路の長さくらべ（2026-10-14 導入・一般向け）

（2026-12-11 運営の指示で**イベント詳細（カード）には出さない**。ホーム画面ヘッダー右上の「広さ比較」からだけ開く。`shared/uxScreens.test.cjs` が検出）
駐屯地・基地の広さを **東京ドーム／東京ディズニーランド／東京ディズニーシー／東京ディズニーリゾート** と、
滑走路の長さを **東京タワー／東京スカイツリー／シロナガスクジラ／乗用車・タクシー／大型バス** と比べる。
純粋ロジックとデータは **`shared/facilityArea.cjs`**（`shared/facilityArea.test.cjs`）、画面は `src/components/SizeCompare.jsx`。
ホーム画面ヘッダー右上（現在地検索・通知の左）の定規ボタンからも開ける（`SizeCompareModal.jsx`。施設は**都道府県ごと**（北から南・`PREFECTURE_INFO` の順）にまとめ、名前・都道府県で絞り込める）。
- 倍率の言い方は比較対象より小さくても「約0.4個分」（「東京ドームの約0.6倍」のように「の」を付けない＝利用者の要望）

- 2026-12-07 に Wikipedia の各記事・元記事と全件を突き合わせ直した（横田・那覇・神町・朝霞を修正。滑走路は全件一致）。数値を足す・直すときも出どころと突き合わせる
- 面積・長さは**目安**。画面に**求め方と「正確でない可能性がある」旨を必ず注記**する（利用者の要望。消さないこと）
- 面積の求め方（`src`）: `pub`＝自治体の資料・報道の公表値（`from` に出どころ）、`wiki`＝Wikipedia の記載、
  `osm`＝OpenStreetMap の敷地の形から計算（**© OpenStreetMap contributors の表示が必要**）。公表値のある施設で突き合わせ済み（帯広 260→253ha 等）。
  共同使用の基地・一部の地区だけの値などは `note` に書いて画面に出す（三沢＝米軍と共同使用の全体、横須賀＝吉倉地区のみ 等）
- 滑走路（`RUNWAYS`）は、いちばん長い滑走路の公表値（Wikipedia の各基地の記事＝航空路誌などの値）。
  ⚠️ 地図データの線の長さはオーバーランを含み数百m長くなる（百里 地図3,345m／公表2,700m）ので使わない
- 地図データが敷地の一部しか表していないもの（駐機場だけ等）は載せない。**面積が分からない施設は表示しない（推測で埋めない）**
- 図は実際の形ではなく、同じ縮尺の正方形（会場の方が広いときは比較対象の大きさのマス目を敷き詰める）
- 施設の照合は会場名 → タイトルの順、長い名前から（「北宇都宮駐屯地」を「宇都宮駐屯地」と取り違えない）。「入間航空祭」のような航空祭名でも引ける
- 施設を足すときは `jsdfFacilities.js` の施設名（種別を除いた部分）と揃える（テストが検査）

## 交通・アクセス案内（2026-10-13 導入）

調査結果は **`docs/TRANSIT_API_2026-10.md`**（Google の経路APIは日本の公共交通に非対応・国内の経路APIは有料）。
純粋ロジックは **`shared/transit.cjs`**、画面は `src/components/AccessGuide.jsx`、経路APIの差し替え口は `api/transit.js`。

- 駅データ: `public/data/stations.json`（国土数値情報 鉄道データ N02・CC BY 4.0。**出典表示が必要**）。
  `scripts/build-stations.mjs` で年1回程度作り直す（スクレイプ毎には実行しない）。開いた人だけが取得（precache しない・SW で90日保持）
- 最寄り駅は**直線距離の近い順の候補**を出して利用者に選ばせる（断定しない）。距離は「直線」と明記
- 目的地は 入場口の座標（運営設定 `access.entrance`）> 天気用座標（accuracy が address/venue/manual のときだけ）> 住所・会場名
- 経路は Google マップの経路検索ページ（Maps URLs・APIキー不要）へ案内。⚠️ **運賃・所要時間・乗換は経路APIの応答だけを表示し、推測で作らない**
- `/api/transit` は既定で `not_configured`。有料APIの接続は**承認後**に `PROVIDERS` へアダプタを足し、
  `TRANSIT_PROVIDER`・`TRANSIT_MONTHLY_LIMIT`（既定0=呼ばない）・各社キーを Vercel に設定する。キーはブラウザに出さない
- 運営の設定: `access`（入口の名称・緯度経度・推奨最寄り駅・推奨バス停・注意事項・公式アクセスURL）。駐車場はガイドの `parking`。
  `/api/admin/event-guides` で FAQ・ガイドと一緒に保存（`MANAGED_KEYS` に含めて上書き保存・取り消しでも残す）
- 位置情報は「現在地から探す」を押したときだけ取得し、保存しない（`vercel.json` の Permissions-Policy は `geolocation=(self)`）

## フロントエンド仕様

- **地域マップ**: 8地域（北海道・東北・関東・中部・近畿・中国・四国・九州）
- **都道府県 emblem**: `regionMap.js` の PREFECTURE_INFO と REGIONS 両方に同じ値が必要（全50件ユニーク）
- **テーマ**: CSS 変数 `var(--bg)` / `var(--text)` / `var(--card)` / `var(--border)` でライト/ダーク切替
- **ブランド色（陸/海/空の `primary`・`accent`）の使い分け**（2026-08-29 導入）:
  - **背景として**使うとき（ヘッダー・選択中ボタン・白ピルの上の文字）は従来どおり `theme.primary` / `theme.accent`
  - **文字・アイコンとして**テーマ面（`--bg`/`--card`/`--tag-bg`）の上に置くときは
    **`var(--brand-fg)` / `var(--accent-fg)`** を使う。日数バッジは `daysFgColor()`（`src/utils/date.js`）
  - 変数の値は `App.jsx` が配色とテーマから決めて `documentElement` に流す。
    ダークの値は `shared/brandColors.cjs` の `foregroundOnDark()`＝色相を保ったまま
    明度を上げて AA(4.5) を満たす色（`shared/brandColors.test.cjs` で検証）
  - ⚠️ 濃いブランド色（陸 `#3a4130`・海 `#0b2545`・空 `#2a4a6b`）をダークの面に**文字として直接置かない**。
    コントラストが 1.1〜1.9 しかなく読めない（2026-08-29 に全画面で発生していたのを修正）
- **画面の使い勝手（2026-12-06。`shared/uxScreens.test.cjs`）**:
  - 一覧の件数（地域・都道府県タブ・絞り込みチップ）は**普段の一覧に並ぶもの**で数える（終了済みはお気に入りのものだけ。「終了済み」チップは別に数える）。
    以前は終了済みも数え、ホームの183件と一覧の209件が食い違っていた
  - 一覧の見出しは**データの更新時刻**（「データ更新 12/06 18:07」）。画面が問い合わせた時刻を出すと古いデータでも最新に見える
  - 詳細画面は、本文を下へスクロールすると見出しを縮める（タイトル1行＋日時）。下部の固定は「詳細・申込方法を見る」（1行に収まる長さ）＋「予定に追加」「共有」の小さいボタンだけ
    （以前はボタン4つ約170px＋見出し約270pxが固定で、縦持ちスマホで本文が画面の半分以下だった）。並びは 開催場所 → アクセス → 天気
  - アイコンだけのボタンを作らない（ホーム右上「広さ比較／窓口検索／通知」。窓口検索の結果から「近くで開かれるイベントを見る」で一覧の近い順へ（現在地はメモリで受け渡すだけ＝`src/utils/nearHandoff.js`）。「大きさ」「近く」のような何をするか分からない語にしない。一覧・詳細の「申請済」）。呼び方は「申請済み」（プライバシーポリシーと同じ語。変えるなら規約改定の手順）
  - 会場欄が「秋田市」のような地域名だけ（住所なし）のときは、地図の下に「会場の正確な位置ではありません」と添える（`shared/eventDistance.cjs` の `isApproximateMapPlace`。距離も「市区町村の中心まで」）
  - 横スクロールの列（`.jsdf-hscroll`）は、続きがある側の端をぼかす（`src/utils/hscrollFade.js` がスクロール位置で `data-fade` を付け替える）。お気に入りが空のときは「イベント一覧を見る」ボタン。詳細の見出しは「開催時間」（英字の「TIME」にしない）
  - 今日で終わり、書かれた終了時刻（「10:00～14:00」の後ろ）を過ぎたイベントは「本日終了」と出して同じ月の最後へ回す（`shared/eventStatus.cjs` の `isFinishedToday`。開始時刻だけ・終日は判断しない）。
    ホームの地域未選択のパネルに「今週末のイベント」（`isWeekendEvent`）。PC の2ペインは何も選んでいないとき一覧の先頭を右に出す（`preview`。URL・閲覧数には反映しない）。
    一覧の注意書きは常に1行（タップで全文）。設定の自動更新は「最新の情報を自動で読み込む」。画面の見出しに英字（EVENTS・SETTINGS 等）を付けない（運営画面は除く）
  - 画像の表示を始めるまで「（現在準備中）」の枠は出さない。通知画面には「通知の設定」と、オフの人に「通知をオンにする」ボタン
- ⚠️ **インラインの `<script>` は CSP のハッシュ許可が要る**（`vercel.json` の `script-src`）。2026-12-06 まで起動時テーマの script が CSP で止まっており、
  全ページでエラー・ダークを選んだ人に白い画面が一瞬出ていた。`shared/bootTheme.cjs` の script を変えたらハッシュも直す（`shared/bootTheme.test.cjs` が検出）
- **起動時のテーマ確定（白フラッシュ対策）**: グローバルCSS は `main.jsx` が JS 実行時に注入するため、
  それまで body はライト色のままで、ダーク利用者はコールドロードのたびに白い画面を経由していた。
  `shared/bootTheme.cjs` の `<style>`＋`<script>` を `vite.config.js` の `bootThemeInject` が
  `index.html` / `admin.html` の `<head>` 先頭へ注入し、**初回描画前に**テーマを確定させる
  （CSS が OS 設定、script が `localStorage['jsdf-dark']` の明示指定を担当）。
  ⚠️ **`index.html` に背景色を直接書かないこと**（ライト固定になり同じ事故が再発する）。
  `BOOT_BG` は `globalStyles.js` の `--bg` と一致必須で、`shared/bootTheme.test.cjs` が実ファイルを
  読んで検証している（ズレると起動直後と描画後で色が変わり、別の形でちらつく）。
- **自分の都道府県**（設定画面。`shared/myPref.cjs`・localStorage `jsdf-my-pref`。2026-11-23）: 設定すると**トップ（/）から開いたときだけ**
  その都道府県のイベント一覧から始める（URL は /list に置き換え＝履歴を増やさない）。一覧を開く操作の既定もその都道府県、地域タブの先頭に★ボタン。
  ⚠️ 共有リンク（/event/… 等）から開いたときは設定で上書きしない。一覧を開く処理に `'all'` を直書きしない（テストが検出）
- **キーワード検索**（一覧。`shared/eventSearch.cjs`。2026-11-23）: NFKC・小文字・カタカナ→ひらがなで比べ、空白区切りは AND。
  イベント名・会場・住所・種目・申込・対象・備考・地本名・開催日（「12月6日」）を探す。⚠️ 検索語を正規表現にしない・長さ上限あり。
  地域を絞っているときは同じ条件で全国の件数を数え、多ければ「全国で探す」を出す（自分の都道府県から始めた人が他県のイベントを見落とさない）。
  0件のときは理由に合わせて「全国で探す」「絞り込みを解除」を出し、絞り込みで0件なのに「公開中のイベントはありません」と言わない
- **新着**（一覧。`shared/eventStatus.cjs` の `isNewlyListed`。2026-12-05）: 初回掲載（`firstSeen`）から3日以内・未終了のイベントにカードの「新着」印と
  絞り込みチップ。events.html の「新着」見出しも同じ関数を使う。端末に何も保存しない（前回の訪問日を覚える方式にすると保存項目が増え、規約の再同意が要る）
- **現在地から近い順**（一覧。`shared/eventDistance.cjs`）: ボタンを押したときだけ位置情報を取り、会場までの**直線距離**を端末内で計算する。
  現在地は送信・保存しない。会場の位置は `weatherLocation`（accuracy が都道府県レベルのものは使わない）か運営の入口座標。
  会場名検索の座標は地本の県名を前置して引いているため、会場名に別の県名があるときは使わない
- **一覧の段階描画**: 最初は24件だけ描き、残りはブラウザの手が空いたときに全部描く（低速端末で1秒以上固まっていた）。
  ⚠️ 小分けに足す方式は描画済みカードも毎回描き直して却って遅い（実測）。スプラッシュ・近くの施設・大きさくらべ・カレンダーは遅延読込
- 表示速度のラボ計測: `node scripts/measure-web-vitals.mjs <URL> / /list`（低速4G相当・CPU4倍遅延。改善前後の比較用。Speed Insights・Vercel Analytics は 2026-12-19 の Cloudflare 移行で廃止）
- **プッシュ通知**: Web Push（`/api/subscribe` に購読を保存 → `/api/notify` で配信）。
  - ⚠️ **VAPID 鍵は 2026-12-19 に作り直した**（Cloudflare 移行時。旧鍵は Vercel の Sensitive 設定で読めず控えも無かった）。
    購読には鍵の識別子 `vk`（公開鍵の SHA-256 先頭16文字）を保存し、送信時に今の鍵でない購読は送らずに消す（`madeWithCurrentKey`）。
    通知をオンにしている端末はアプリを開いたときに鍵を確かめ、違えば新しい鍵で登録し直す（`refreshPushKeyIfRotated`。許可ダイアログは出ない）。
    **鍵を変えるとオンにしていた人の通知が届かなくなる**ので、むやみに変えないこと。連絡先は `VAPID_SUBJECT`→`VAPID_EMAIL`→サイトURL（`vapidSubject`）
  旧 ntfy.sh トピック方式（`NTFY_TOPIC` / NtfyGuideModal）はアプリ側では廃止済みで、
  ntfy は scrape.yml からの管理者・地域別通知にのみ残っている（`src/config.js` 冒頭の注記を参照）
  - 送信は commit → デプロイ → **公開サイトの events.json が今回の updatedAt を返すことを確認**（`scripts/wait-for-live-data.mjs`。
    最大5分・失敗させない）→ 配信枠待ち の後（Issue #16）。新着が1件ならその個別ページ（`/event/<id>`）、複数なら `/list` を開く。
    新着の判定は**書き出した公開データ**で行う（検疫・除外したイベントを通知しない＝通知から404へ飛ばない）
  - **地域・種目の絞り込み**（`shared/pushFilter.cjs`）: 設定画面で選んだ値を購読と一緒に保存し、`/api/notify` が端末ごとに当てはまる
    新着だけで通知文を作る（当てはまらない端末には送らない）。空＝すべて。SW の購読更新（pushsubscriptionchange）は以前の endpoint を
    送り、サーバーが絞り込みを引き継ぐ。`batchId`（公開データの更新時刻）が同じ呼び出しは二度送らない（`push:batch:*`・1日）
- **公式リンクの検査**: `.github/workflows/link-check.yml`（週1回）→ `scripts/check-links.mjs`（`shared/linkCheck.cjs`）。
  正直な UA・robots.txt 順守・3秒間隔。404/410 だけをリンク切れとし、403・ボット確認画面は「確認できず」（回避しない）。
  ⚠️ 取得先はスクレイプした値なので内部ネットワークへ接続しない: URL の形（IP直書き・localhost・内部向けドメイン・特殊ポート）を `isPublicHttpUrl` で弾き、
  **名前解決の結果**を `isPrivateAddress` で検査して検査済みのアドレスにだけ接続する（`makeSafeLookup` を node:http/https の `lookup` に渡す。
  fetch は名前解決を差し替えられないので使わない）。リダイレクトは robots.txt を含めて1段ずつたどり、行き先ごとに検査し直す

## PWA（ホーム画面アプリ）（2026-09-01 整備）

ブラウザで見たときと、ホーム画面に追加したときで**見た目が変わらない**ようにする。
配色（陸/海/空）は利用者が選べるため、OS 側が使う値も選んだ配色に追従させる。

**`shared/pwaTheme.cjs` が唯一の出どころ**（色・アイコン・ショートカット・manifest 本体）。
`vite.config.js`（既定の `manifest.webmanifest`）と `scripts/generate-manifests.mjs`
（配色ごとの `public/manifest-<scheme>.webmanifest`）が同じ `buildManifest()` を使う。

| OS が見る値 | 効くところ | 反映のしかた |
|---|---|---|
| `<meta name="theme-color">` | ステータスバー／タイトルバー | `shared/bootTheme.cjs` が**初回描画前**に生成。配色変更時は `App.jsx` が更新 |
| manifest の `theme_color` | インストール時のバー色 | 配色ごとの manifest（`<link rel="manifest">` を実行時に差し替え） |
| manifest の `background_color` | 起動時に OS が出すスプラッシュの地色 | 同上。**SplashScreen の暗い地色と揃える** |
| manifest の `icons` | ホーム画面アイコン | 配色ごとに `icon-<scheme>-{192,512}.png` |
| `<link rel="apple-touch-icon">` | iOS のホーム画面アイコン | `bootTheme.cjs` / `App.jsx` が差し替え |

- ⚠️ **`index.html` に `<meta name="theme-color">` を直書きしないこと**。静的に書くと
  「HTML の既定色 → JS が上書き」で起動のたびに色が変わって見える（`bootTheme.cjs` が生成する）
- ⚠️ **`background_color` に明るい色を置かないこと**。アプリ側のスプラッシュはどの配色も暗いため、
  白系だと起動のたびに白い画面を経由する（`#f5f6f8` 固定だった。2026-09-01 修正）
- ⚠️ **manifest に `orientation` を書かないこと**。`portrait` に固定するとアプリ内の
  「表示の向き」設定（縦/横/自由回転）がインストール版だけ効かず、横向きレイアウトを一切使えない
- 全画面利用の宣言は `mobile-web-app-capable`（標準）と `apple-mobile-web-app-capable`（iOS 用の旧名）の
  **両方**を書く。`viewport-fit=cover` ＋ `black-translucent` で内容をステータスバー下まで広げ、
  各画面が `env(safe-area-inset-*)` で余白を取る
- 色・パス・ショートカットを変えたら **`npm run generate-icons && npm run generate-manifests`**
  （`npm run build` に組み込み済み）。`shared/pwaTheme.test.cjs` が
  `src/config.js` の配色・SplashScreen の地色・`App.jsx` の ROUTE_SCREENS・生成済みファイル・
  アイコンの実在を突き合わせ、ズレていれば CI を落とす

### ショートカット（ホーム画面アイコンの長押し）
`SHORTCUTS`（`shared/pwaTheme.cjs`）に定義。`/list`・`/favorites`・`/notifications`・`/settings`。
**URL は `App.jsx` の `ROUTE_SCREENS` に実在するパスであること**（無いと404画面に着地する。テストで検証）。
表示名はアプリ内の画面名と揃える（ランチャーと画面で呼び名が違うと迷う）。iOS は非対応。

### 未読バッジ（アイコン右上の数字）
`src/utils/appBadge.js`（Badging API）。**通知をオンにしている人にだけ出す**。
- アプリを開いている間 … `App.jsx` が「お知らせの未読件数」を書き込む（既読にすると消える）
- アプリを閉じている間 … `src/sw.js` の `push` ハンドラが受信のたびに +1 する
- Service Worker は localStorage を読めないため、件数は **IndexedDB（`jsdf-badge`）で共有**する。
  アプリ側が書くときに IndexedDB も揃えるので、既読にすれば SW 側の数え上げもリセットされる
- ⚠️ `usePushSubscribed` は **true/false/null（判定前）の3値**。購読確認は非同期なので、
  判定前に false 扱いで消すと SW が数えたバッジを起動直後に失う
- 未対応環境（Firefox・iOS16.3以前・非インストール）では何も起きない。例外も投げない
- ⚠️ 端末内の保存項目が増えるため、**プライバシーポリシーの記載と `LEGAL_VERSION` を更新済み**
  （2026-09-01。localStorage だけと書いてあったところに IndexedDB を追記）

## オフライン対応（2026-08-26 導入）

通信できない状態でもイベントを閲覧できる。**「今見えている情報がいつ時点のものか」を必ず画面に出す**のが原則。

- **データの永続化**: `useEvents` が取得成功データを `localStorage['jsdf-events-cache']`（約140KB）へ保存し、
  起動時の初期値にする。SW キャッシュが失効・破棄されても空アプリにならない
- **Service Worker**: `/data/events.json` は NetworkFirst のまま、**フォールバックの寿命を30日**にした。
  以前は `maxAgeSeconds: 300` で、5分を過ぎたキャッシュが破棄されオフラインだと1件も出なかった。
  maxAge は「鮮度の上限」ではなく「ネットワーク失敗時にどこまで古いものを出してよいか」の上限
- **キャッシュ由来の判別**: SW の `markFromCache` プラグインがキャッシュから返す応答に `X-From-Cache: 1` を付ける。
  これが無いと「オフラインなのに取得成功」と誤判定する（NetworkFirst のフォールバックは 200 で返るため）
- **表示**: `OfflineNotice`（ポップアップ）で知らせる（2026-08-29 に常時表示の帯から変更）。
  ブラウザがオフラインなら「現在オフラインです」、通信はできるが取得に失敗したなら「最新の情報を取得できませんでした」＋再試行。
  **画面上下に帯を出し続けない**（狭い画面で一覧の領域を常時奪うため）。閉じたあとは何も残さない。
  - 発火は「サイト表示時（初回取得が決着した時点）」と「通信が切れた時」の2つ。`App.jsx` が判定する。
    ⚠️ `stale` はキャッシュ起動時の初期値が `true` なので、**`checkedAt` が付く（初回取得が決着する）まで判定しない**
    （決着前に見ると、取得に成功する場合でも一瞬ポップアップが出る）。
  - 同じ切断のあいだは出し直さない（`offlineNoticeShown` ref）。オンラインに戻ると自動で閉じ、次に切れたらまた知らせる。
  - 閉じた状態は**保存しない**（端末に新たな保存項目を増やさない＝ポリシーの記載を増やさない）。
    次にサイトを開いたときは、オフラインならまた知らせる。
  - 帯を無くした代わりに、一覧ヘッダーの時刻表示を `stale` のとき「最終取得 …」に切り替える
    （「確認 <今の時刻>」のままだと最新を取れたように読めてしまう）。
- **オフラインで動かない機能**は事前に代替表示へ切り替える（失敗させてから気付かせない）:
  天気カード・Google マップ埋め込み（`useOnline`）・不具合報告の送信・通知の登録/解除
- **復帰**: `online` イベントで自動的に再取得する

⚠️ **Playwright の `context.setOffline(true)` は Service Worker のネットワークまでは遮断しない**（SW は別ターゲット）。
オフラインの検証は**プレビューサーバー自体を停止**して行うこと。

## 404 ページ（2026-08-26 刷新）

| 経路 | 担当 | HTTPステータス |
|---|---|---|
| SPA の不明なURL・掲載終了イベント（`/event/:id`） | `src/components/NotFoundScreen.jsx` | 200（SPA のため）＋ `robots: noindex, follow` を動的付与 |
| 静的パス（`/events/<県>.html`・`/data/*` 等） | `public/404.html` | 404（Cloudflare の `not_found_handling: "404-page"`。旧 Vercel も自動で返す） |

- `NotFoundScreen` は理由を出し分ける（`reason='event'`＝掲載終了の可能性 / `'path'`＝不明なURL）
- 行き止まりにしないため、開催が近いイベントを最大4件提示する
- `vercel.json` の rewrite 除外リストに `404\.html` を入れてある（入れないと rewrite に飲まれて index.html が返る）。
  Cloudflare では SPA のパスを `cloudflare/worker.js` の `SPA_PATHS` に列挙し、それ以外の無いファイルは 404.html になる。
  **画面（`App.jsx` の `ROUTE_SCREENS`）を足したら `SPA_PATHS` と `wrangler.jsonc` の `run_worker_first` にも足す**（テストが検出）

## 利用規約・プライバシーポリシーの同意（2026-08-26 導入）

**規約・ポリシーを改定したら、各利用者に一度だけ再同意を求める。同意が得られなければアプリを使わせない。**

- 判定: `src/constants/legal.js` の `LEGAL_VERSION` と `localStorage['jsdf-legal-accepted']` を比較
  （記録なし＝初回 / 値が違う＝改定による再同意 / 一致＝不要）
- 表示: `src/components/ConsentGate.jsx`。同意するまで**アプリ本体を描画しない**。運営者ページ（`/admin.html`）は対象外
- 同意しない場合: 確認 → `window.close()` を試み、閉じられない環境では終了画面を出し続ける（実質的に利用不可）。
  誤操作からの復帰用に「同意画面に戻る」だけ残している
  （※ スクリプトが開いたタブでない限り `window.close()` はブラウザに拒否される。終了画面が実質の遮断）

### 改定したときの手順（順番を守ること）
1. `src/constants/privacy.js` / `terms.js` を修正する
2. **`LEGAL_VERSION` を新しい日付に上げる**（上げ忘れると再同意が求められず、古い同意のまま使われる）
3. `LEGAL_REVISED_AT`（表示用）と `LEGAL_CHANGES`（変更点の要約）を更新する
4. 実装との整合を必ず確認する。**「使っていない」と書いたものを使っている状態を作らない**
   （2026-08-26 の監査で、ポリシーが「アクセス解析は使用していません」と書く一方 `src/main.jsx` が
   Vercel Analytics / Speed Insights を注入していた。ほかに位置情報・方位センサー・Google マップ埋め込みが未記載だった）

## 共通化のルール（重複定義を作らない）

同じ値・同じ計算を2か所に書かないこと。過去に「片方だけ直してズレる」事故が起きている。

| 対象 | 唯一の出どころ | 使う側 |
|---|---|---|
| 「終了済み」を残す日数 | `shared/eventStatus.cjs` の `ENDED_KEEP_DAYS`（7日） | `src/hooks/useEvents.js`（表示フィルター）／`scraper/index.js`（writeOutput の削除判定） |
| JST の「今日」(YYYY-MM-DD) | `src/utils/date.js` の `jstTodayStr()` | 画面各所（以前は5ファイルで重複定義＋12か所にインライン展開されていた） |
| 日数バッジの文字色 | `src/utils/date.js` の `daysFgColor()` | 一覧・地域・お気に入り（背景の淡い塗りは `daysColor()` を継続） |
| 陸海空の判定 | `shared/branch.cjs` | フロントの絞り込み／運営テンプレ／管理API |
| タグ（申込要否・属性）の定義と判定 | `shared/tags.cjs` | スクレイパーの付与（`guessTags`）／フロントの絞り込みチップ・件数 |
| タイトル整形・不正判定 | `shared/titleQuality.cjs` / `shared/officeTitle.cjs` | スクレイパー／フロント／スクリプト |
| ブランド色の文字用 | `shared/brandColors.cjs` ＋ CSS 変数 `--brand-fg`/`--accent-fg` | 全画面（上記「テーマ」参照） |
| PWA の色・アイコン・ショートカット | `shared/pwaTheme.cjs` | `vite.config.js`（既定 manifest）／`scripts/generate-manifests.mjs`（配色別）／`scripts/generate-icons.mjs`／`shared/bootTheme.cjs`／`src/App.jsx` |
| 配信スロット・打ち切り期限・開始位置のずらし | `shared/scrapeDeadline.cjs` | `scraper/index.js`（締切・ローテーション・前回データ引き継ぎ）／`.github/workflows/scrape.yml`（通知の待機時刻） |
| 変更・中止の種別・連動する開催状況・公開形 | `shared/eventChanges.cjs` | `/api/admin/event-changes`／`/api/manual-events`／詳細・一覧・お気に入り・運営画面 |
| FAQ・参加準備ガイドの項目・状態・公開形 | `shared/eventGuide.cjs` | `/api/admin/event-guides`／`/api/admin/events`／`/api/manual-events`／詳細・運営画面 |
| 閲覧数の集計・重複判定・並べ替え | `shared/viewStats.cjs` | `/api/view`／`/api/admin/view-stats`／`src/utils/viewTracker.js`／運営画面 |
| 駅候補・目的地の決め方・経路URL・経路応答の正規化 | `shared/transit.cjs` | `AccessGuide.jsx`／`/api/transit`／`/api/admin/event-guides` |
| イベント個別ページ・Event 構造化データ・今週末の範囲・関連イベント | `shared/eventPage.cjs` | `middleware.js`／`scripts/generate-events-html.mjs`／`FilterBar.jsx`／`DetailScreen.jsx` |
| 現在地からの距離・会場座標の採否 | `shared/eventDistance.cjs` | `ListScreen.jsx` |
| 新着通知の地域・種目の絞り込み | `shared/pushFilter.cjs` | `/api/subscribe`／`/api/notify`／`SettingsScreen.jsx` |
| 自動収集イベントの ID の引き継ぎ（URL を変えない） | `shared/eventIdContinuity.cjs` | `scraper/index.js`（writeOutput） |
| 照合済み追加イベントの検査・合流 | `shared/verifiedEvents.cjs`（データは `data/verified-events.json`） | `scraper/index.js` |
| 申込の受付状況（申込受付中・締切間近） | `shared/eventStatus.cjs` の `applicationState` | `FilterBar.jsx`／`ListScreen.jsx` |
| 管理APIの対象イベントの所属解決 | `api/_eventScope.js` | `/api/admin/overrides`／`/api/admin/event-changes` ほか |
| 公開URL・許可オリジン | `shared/siteUrl.cjs` | 全体（上記「セキュリティ構成」参照）／`shared/domainNotice.cjs` |
| ドメイン移行のお知らせを出すか | `shared/domainNotice.cjs` | `src/App.jsx`（`src/components/DomainNotice.jsx` を出す判断） |

## 天気予報（イベント詳細）

イベント詳細画面の「開催日時」と「開催場所」の間に、開催日の天気予報カードを表示する。
**ロジックの本体は `shared/weather.cjs` に集約**（純粋関数＋redis/fetch注入の orchestration）し、
スクレイパー・Vercel Function・フロント・テストで共有する（`shared/weather.test.cjs` で検証）。

### weatherLocation スキーマ（events.json 各イベント・任意）
```json
{
  "latitude": 35.681,            // 小数3桁
  "longitude": 139.767,          // 小数3桁
  "label": "東京都千代田区",      // 表示用（都道府県＋市区町村など）
  "accuracy": "address",         // 下表
  "source": "gsi",               // 'gsi' | 'manual'（任意・無くても壊れない）
  "geocodedAt": "2026-06-28T12:00:00+09:00"  // ISO+09:00（任意）
}
```
`source`/`geocodedAt` は後方互換のため**無くても画面が壊れない**こと。手動編集で座標を消す場合は
`weatherLocation: null` ＋ `weatherLocationNeedsUpdate: true`（公開APIでは除去）。

| accuracy | 意味 | 天気カードの挙動 |
|---|---|---|
| `address` | 住所からの座標 | 通常の「開催日の天気予報」 |
| `venue` | 会場名からの座標（都道府県名を前置して検索＝同名会場の衝突回避） | 通常の「開催日の天気予報」 |
| `manual` | 管理画面の手動入力 | 通常の「開催日の天気予報」 |
| `municipality` | 市区町村レベル | 天気は表示するが「開催地域の参考予報」バッジ＋注記 |
| `prefecture` | 都道府県代表地点のみ | **Open-Meteo を呼ばず非表示**（「詳細な位置を特定できないため表示できません」）。将来 `allowPrefecture` 設定で許可可能 |

### ジオコーディング（スクレイプ時 / `scraper/lib/geocode.js`）
- 国土地理院（GSI）住所検索API（無料・キー不要・日本の住所/施設名に強い）。**返却は `[経度,緯度]` の順**。
- `address → venue → municipality → prefecture` の順に試し、最初のヒットを採用。`writeOutput` 内で付与。終了済みは付与しない。
- **キャッシュキーは `pref + 正規化住所 + 正規化会場名`**（`shared/weather.cjs` の `geocodeCacheKey`）。会場名だけだと同名会場・住所変更で誤座標を再利用するため。住所/会場が変われば別キーで再取得。正規化＝NFKC・全半角空白統一・改行/連続空白圧縮・郵便番号(〒)除去。
- 結果は **`scraper/geocode-cache.json`（コミット対象）** に永続化。1実行内は同一GSIクエリをメモ化。
- 完了時に accuracy 別件数＋成功率をログ。前回比で `prefecture` 急増 / `address`・`venue` 大幅減 / `missing` 発生 / 成功率低下 のとき **GitHub Actions 警告（`::warning::`）**（デプロイは止めない）。

### 天気API（`/api/weather.js`）
- 入力 `latitude/longitude/date`。検証＝数値・日本範囲・**実在日付**（`2026-02-30` 等を弾く）・今日(JST)から 0〜16日。
- **日付境界は Asia/Tokyo 基準**（`jstTodayStr`/`daysAhead`。サーバーUTC/実行環境TZに非依存）。
- Open-Meteo daily（`weather_code`/`temperature_2m_max`/`temperature_2m_min`/`precipitation_probability_max`/`wind_speed_10m_max`、timezone `Asia/Tokyo`）を取得し、**対象日が応答に存在するか・各値が数値/許容null かを検証**。対象日が無ければ `422 {error:'forecast_not_available'}`。
  - ⚠️ **Open-Meteo の実地平は「今日＋15日」まで**（`forecast_days` 最大16＝今日含む16日）。検証上は 0〜16日を受理するが、ちょうど **+16日** の日は Open-Meteo にデータが無く `forecast_not_available` になり得る（翌日には +15 になり取得可）。
- **キャッシュ二段＋stale フォールバック**:
  - `weather:{lat3}:{lon3}:{date}` … 通常キャッシュ。TTL: 0-2日=1h / 3-7日=6h / 8-16日=12h。＋CDN `Cache-Control s-maxage`。
  - `weather:last-success:{lat3}:{lon3}:{date}` … 最終正常データ（72h）。取得成功時に併せて保存。
  - Open-Meteo 失敗時は最終正常データを `stale:true` で返す（無ければ `502`）。
- **座標キーは小数3桁（約100m単位）に丸めて共有**：近隣会場の予報はほぼ同一で、API負荷削減を優先するため意図的に同一キャッシュにする。より高精度が必要なら4桁へ。`-0`/浮動小数点表記の揺れは `coord3str`/`roundCoord3` で正規化（共通化）。
- APIキー不要（秘密情報をフロントに出さない）。

### 表示（`src/components/WeatherCard.jsx`）
- 詳細画面でのみ遅延取得（一覧では取得しない）。表示判定は `decideWeatherDisplay`（共有）。
- 全表示で共通注記「天気予報は参考情報です。開催・中止・内容変更については、必ず主催者の公式情報をご確認ください。」を表示。
  - `municipality`: 「開催地の市区町村を基準にした参考予報です。」を追加
  - `stale:true`: 「現在、最新の予報を取得できないため、前回取得した情報を表示しています。」を追加（バッジ「前回の情報」）
- 出典＝天気予報 Open-Meteo／座標検索 国土地理院 をカード内に併記。
- **Service Worker（`src/sw.js`）**: `/api/weather` は補助キャッシュのみ（NetworkFirst・`weather-cache-v1`・maxAge 10分・maxEntries 50）。主キャッシュはサーバー側(Redis+CDN)。長期間古い予報を返さず、障害時のみ短期フォールバック。サーバーの `stale:true` と SW由来の古い応答は別物（前者は本文フラグで判別）。

### 運営画面（/admin.html）のタブ（スマホ）
スマホ（1列表示）では、タブ（公開中・下書き・終了済み・閲覧数・報告・在席状況）を**1行の横スクロール**にし、本文の**左右スワイプ**でも切り替える
（6タブが2段に折り返して窮屈だったため。2026-10-13）。判定は `shared/swipe.cjs`。入力欄・横スクロールする部品（並べ替えバー等）の上で始まった操作は切り替えない。
PC幅では従来どおり折り返し表示。

### 運営画面の編集記録・統計出力・地本別URL（2026-10-13）
- **編集記録**: 誰がいつ何をしたかを、イベント本体（手動）／上書き（自動収集）の `_log` に残す（`shared/editLog.cjs`。新しい順・最大50件。
  追加・修正・状態変更・上書き・変更登録・FAQ・画像のすべての保存経路で `withLog`）。`_` で始まるキーは公開APIが必ず除去する。
  運営画面は `GET /api/admin/history?targetId=<ID>`（編集できる人なら閲覧可。監査権限があれば監査ログの該当分も返す）を `EditLogPanel` で表示
- **統計の出力**: 「閲覧数」タブの出力（`ReportExport.jsx`）。`GET /api/admin/view-stats?report=1` が担当範囲の掲載中・運営登録・
  過去（アーカイブ）全件と閲覧数を返し、`shared/reportExport.cjs` が Excel（無圧縮ZIPの .xlsx・依存なし）／CSV（BOM付き・数式無害化）／
  PDF（運営画面に重ねる印刷用プレビュー→ブラウザの「PDFに保存」）にする。⚠️ 別タブ・ファイル表示へ移さない（ホーム画面アプリは戻るボタンが無く
  運営画面に戻れない。2026-10-14 修正）: PDF は画面内プレビュー＋「運営画面に戻る」（端末の戻るでも閉じる）、Excel/CSV はスマホでは共有シート。
  ⚠️ 印刷用HTMLにスクリプトを書かない（CSP `script-src 'self'`）。
  閲覧数は Upstash の1リクエスト上限に収まるよう ID を400件ずつ読む
- **地本別の運営画面**: `/admin/<地本>`（vercel.json で `/admin.html` へ振り替え。`shared/adminPref.cjs`）。URL で権限は広がらない。
  ログイン画面はどの地本でも共通で、地本名の案内・タブ名はログイン後にだけ出す（担当違いなら警告と担当地本へのリンク）。
- **画面の更新反映（公開アプリ・運営画面とも）**: index.html / admin.html は SW の precache から返るため、デプロイ直後は古い画面が出る。
  ホーム画面アプリは閉じても裏で残るので、開き直しても読み込み直されない（2026-12-07 に「PWAに反映されない」と報告。公開アプリには仕組みが無かった）。
  `src/utils/swUpdate.js`（`main.jsx`・`admin-entry.jsx` の両方が呼ぶ）が、画面に戻るたびに新しい版を確かめ、新しい SW の制御開始（controllerchange）で読み直す
  （開いた直後・画面に戻って20秒以内は自動、裏にいる間の切り替わりは次に戻ったとき。それ以外と、保存していない入力があるとき＝`src/utils/unsavedGuard.js`・運営画面の編集途中は画面下の案内から）
  アカウントは `scripts/admin-accounts.mjs`（init/add/passwd/disable/list/check/encode）で作る。手順は `docs/ADMIN_ACCOUNT_SETUP.md`。
  `*.local.json`/`*.local.csv`（パスワード・ハッシュ）は .gitignore 済み
- **タグの排他**: 「入場無料」⇔「要予約」、「家族向け」⇔「学生向け」は同時に選べない（申込要否の選択も含む）。`shared/tags.cjs` の
  `EXCLUSIVE_TAG_GROUPS`/`tagConflict`。画面は押せなくし、API（events・overrides）は 400。タグを触らない保存は既存データで止めない
- **会場の選択肢**: 案内所・事務所は `public/data/offices.json`（最新の窓口データ）をそのまま使う。駐屯地・基地は `src/data/jsdfFacilities.js`
  （手作業の一覧）。地本と住所の都道府県の一致を `shared/facilities.test.cjs` が検査（2026-10-13 に守山＝岐阜・築城＝大分等の誤りを修正）

### 運営画面（/admin.html）の入力欄
イベントの追加・修正フォームは **基本 → 開催日時 → 分類 → 会場 → 詳細・リンク** の順にセクション分けする。
各欄には「何に使われるか・未入力だとどうなるか」を `hint` で添える（運営が判断に迷わないため）。
- **分類**は公開サイトの絞り込みに直結する。イベント種別（9値）・申込要否（1つ）・**タグ（複数選択）**・自衛隊の種別（複数選択）
  はすべて `shared/*.cjs` の定義からUIを生成する。**画面側に選択肢を直書きしないこと**（ズレの再発防止）
- **天気予報用の座標**は任意。空なら会場名・住所から自動取得する。`accuracy` が `prefecture` だと天気を表示しないため、
  その場合に手動で入れられるようにしてある（緯度経度の両方が日本の範囲のときだけ `accuracy:'manual'` で保存）。
  自動収集イベント（override 経路）では座標を上書きしない
- CSV 出力の列は画面の項目と揃える（配列は「・」区切り）

### 管理画面で修正されたイベント
- 場所/住所が変更されたら保存時に `weatherLocation: null` ＋ `weatherLocationNeedsUpdate: true` にして再ジオコーディング待ちにする（`api/admin/events.js`）。
- 緯度経度の手動入力に対応（`weatherLocation` に numeric lat/lon を渡すと `accuracy:'manual'` で保存）。UI（「座標を再取得」ボタン・手動入力欄・現在の座標/精度表示）は別タスク。

## セキュリティ構成（2026-06-13導入）

通常の閲覧は誰でも可能。**書き込み経路のみ**を以下で保護している。新しいAPIを追加する際は必ず同じ防御（`api/_security.js`）を通すこと。

| 経路 | 防御 |
|------|------|
| 静的データ（events.json等） | GitHub push権限 + Vercelトークンのみ。**masterはブランチ保護**（force-push・削除禁止） |
| `/api/subscribe`（購読の登録/解除） | オリジン検証（自サイトのみ。CORS「*」廃止）＋ push endpoint のURL検証（正規プッシュサービスのみ）＋ 保存フィールド限定 ＋ IPレートリミット（20回/10分） |
| `/api/notify`（通知送信） | `NOTIFY_SECRET`（**タイミングセーフ比較**）＋ IPレートリミット（10回/10分） |
| 全ページ | セキュリティヘッダ（nosniff / X-Frame-Options DENY / Referrer-Policy / Permissions-Policy / HSTS）を vercel.json で付与 |
| `/api/report`（バグ報告） | 投稿は同一オリジン必須（CSRF）＋IPレートリミット（5件/10分）。報告本体は Redis のみに保存（TTL既定60日）し、外部（ntfy等）へは送らない。閲覧は `report:read`、連絡先実値・削除は `report:manage` |
| `/api/admin/*`（管理） | サーバー側セッション認証（HttpOnly Cookie）＋ RBAC（deny-by-default）＋ スコープ強制＋ 監査ログ。下記参照 |

- レートリミットは Upstash Redis（既存のKV）の INCR+TTL。Redis障害時はブロックしない（可用性優先）
- **本番URL（ドメイン）は `shared/siteUrl.cjs` が唯一の出どころ**。環境変数 `SITE_URL` を設定すると
  canonical・OGP・sitemap・robots・llms・IndexNow・書き込みAPIの許可オリジンがすべて切り替わる。
  コードにドメインを直書きしないこと（`shared/siteUrl.test.cjs` が直書きを検出して CI を落とす）。
  ⚠ `vercel.json` の `Access-Control-Allow-Origin` だけは静的JSONのため手で直す（テストがズレを検出する）。
  移行の手順・注意点（利用者の localStorage と Web Push 購読はオリジンが変わると失われる等）は
  **`docs/DOMAIN_MIGRATION.md`** を参照
- **現在の公開URL: `https://jsdf-chiiki-events.jp`**（2026-09-03 に `*.vercel.app` から移行）。
  旧ドメインは `LEGACY_ORIGINS` に残してあり、書き込みAPIは当面どちらのオリジンからも通る
- ⚠ **`SITE_URL` は「コードの既定より優先される」ため、シークレットに旧ドメインが残っていると
  静的ページ・sitemap が旧ドメインで生成され、スクレイプの自動コミットで移行が巻き戻る**。
  これを防ぐため **`siteUrl()` は `LEGACY_ORIGINS` の値を公開URLとして採用しない**
  （捨てたドメインを公開URLに指定するのは設定として成立しないため既定へ落とす）。
  `scripts/check-site-url.mjs` が scrape.yml / deploy.yml の冒頭で更新漏れを警告する
  （**ジョブは落とさない**。落とすとスクレイプが止まりデータが更新されない方が害が大きい）。
  ただし scrape.yml の Web Push 送信先はシークレットを直接使うため、更新は結局必要。
  切り戻すときは `SITE_URL` を旧URLに戻すのではなく**移行コミットを revert する**
  （`vercel.json` の CORS と `index.html` の canonical は静的なので環境変数では戻らない）

### 管理者認証・認可（2026-06-28 強化。詳細は SECURITY.md / OPERATIONS.md）
- **総当り対策**: ログインは IP レート制限（10回/10分）＋**アカウント単位の指数バックオフ施錠**（5回失敗で5分→10分→20分→…最大60分。施錠中は資格情報を検証しない）。この施錠を迂回させないため、ヘッダ認証は既定で無効（上記 `LEGACY_HEADER_AUTH`）。認証を伴う管理APIには残らずレート制限を入れること（2026-08-26 に `presence` の抜けを追加）。
- **認証**: ログイン成功で**サーバー側セッション**を発行し HttpOnly/Secure/SameSite=Strict Cookie で保持（`shared/session.cjs`・`api/admin/login.js`・`logout.js`）。セッションは Redis 保存・絶対期限/無操作失効・アカウント無効化で失効。パスワードは **scrypt** 対応（平文は移行期のみ `LEGACY_PLAINTEXT_PASSWORDS=true`）。クライアントはパスワードを保存しない。
- **sessionVersion**: アカウントの版番号をセッションへ刻み、毎リクエスト照合。値を上げると旧セッションは失効。**パスワード変更時は必ず +1**（`sessionStillValid`）。
- **キャッシュ禁止**: 全 `/api/admin/*` は `noStore()` で `Cache-Control: no-store, private`（成功/エラー問わず）。
- **CSRF多層防御**: 状態変更(POST/PUT/PATCH/DELETE)は `requireSameOrigin`＝Origin完全一致＋`Sec-Fetch-Site: same-origin`要求、cross-site/Origin欠落は403。非ブラウザ正当経路は `INTERNAL_API_SECRET`(x-internal-secret)で分離。判定の純粋関数は `shared/session.cjs` の `csrfDecision`。
- **認可（RBAC・deny-by-default）**: `shared/authz.cjs`。ロール `office_editor`/`office_manager`/`pco_admin`/`national_admin`/`auditor`/`system_admin`。権限・スコープは**サーバーの認証済みアカウントからのみ**判定。クライアント送信の `pref`・個人番号・role は信用しない（旧 `x-admin-staff` 方式は廃止＝`ENABLE_DEV_STAFF` で開発時のみ）。
- **IDOR対策**: イベント/オーバーライドの所属地本は**サーバー側で実データから解決**（手動イベントは Redis、スクレイプは events.json）して判定。存在しない対象は拒否。`/api/admin/overrides` の GET/POST/DELETE もスコープ強制。
- **監査ログ（追記専用）**: `writeAudit`（`manual:history`）。操作・ログイン成功/失敗・権限拒否を requestId/操作者(displayId)/地本/事務所/対象/result/変更前後付きで記録。**削除APIは廃止**（history DELETE は405）。
- **新APIを足すときは必ず `requireAuth` → `hasPermission`/`canManageScope` → `writeAudit` の順を通すこと。**
- **依存パッケージの脆弱性は `node scripts/audit-deps.mjs` で監査する**（PR チェック・週1回の `security-audit.yml`）。
  `security/audit-allowlist.json` に無い指摘・期限切れで失敗する。直せない指摘だけを理由・対策・期限（最長6か月）つきで足す。
  `pr-check.yml` を `npm audit` 単体に戻さないこと（修正版の無い指摘で全 PR が赤になり、ゲートとして機能していなかった）。経緯は `docs/security-audit-20261028.md`
- 運営APIの処理は `api/admin/_<名前>.js` に書き、`api/admin/[action].js` の `HANDLERS` に登録する（関数数の上限対策。上記「デプロイ」参照）。

### 過去イベント閲覧（管理・閲覧専用）
- `GET /api/admin/past-events`（`shared/pastEvents.cjs` に純粋ロジック集約）。**過去イベント＝`effectiveDate(endDate||date) < 今日(Asia/Tokyo)`**。
- **監査ログ（`manual:history`）・削除済みイベント・将来/開催中イベントとは区別**する。削除済みは含めない（本体が無いため。削除痕跡は監査履歴で確認）。
- データ源を統合: 手動イベント（Redis `manual:events`）＋スクレイプ（`events.json`）＋override 反映。**ID重複は手動を優先**。
- 認可は `canManageScope`（deny-by-default）。office ロールは自office一致のみ（**スクレイプは office 欄が無いため pco_admin 以上のみ閲覧可**）。pco_admin=自地本/national=全国。**クライアントの pref/office では拡大不可**（サーバーの実データで判定）。
- クエリ: `from/to/status/q/office/pref/limit(既定50・最大100)/offset`。不正日付/limit は 400・新しい順・`no-store`・GET のため状態変更CSRFは適用しない。
- **保存方針（2026-08-26 確定）**: 収集したデータは**運営側に蓄積し、公開サイトは1週間だけ持つ**。
  - 公開（`public/data/events.json`）… 終了後 **7日**（`ENDED_KEEP_DAYS`）で削除。フロントも同じ7日で切る。
  - 運営（`data/events-archive.json`）… **期限を切らずに蓄積**する。`ARCHIVE_RETENTION_DAYS` を
    明示的に設定したときだけ日数で打ち切る（既定 0 = 無期限）。件数上限 `ARCHIVE_MAX`（既定 200000）は暴走防止の安全弁。
  - **アーカイブは `public/` の外に置く**。`public/data/` に置くと静的配信されて誰でも全履歴を
    取得でき、この保存方針が成立しない。運営APIは**ファイルシステム**から読む
    （Vercel では `includeFiles: "data/**"` で関数バンドルへ同梱。`EVENTS_ARCHIVE_PATH` で配置を差し替え可能）。
    Cloudflare ではファイルシステムが無いため、ビルド時に `dist/_internal/events-archive.json` へ置き、
    Worker が `/_internal/*` への外からのアクセスを 404 にしたうえで、内部からだけ読む（`api/admin/_past-events.js`）。
  - `data/**` を変更したらデプロイが必要（関数バンドルに載るため）。scrape.yml / deploy.yml のトリガーに追加済み。
  - 手動イベント（Redis）は削除まで残る。
- UI: 運営画面に「現在・今後／下書き／**過去イベント**」タブ（`src/components/PastEventsPanel.jsx`、閲覧専用）。監査履歴は別表示。
- 将来のイベントID移行・恒久アーカイブ設計とは別課題（本機能は現存データの閲覧のみ）。

### データ品質ゲート（CI）
- `shared/dataQuality.cjs` + `scripts/check-data-quality.mjs`。ID重複/構造破損/不正・非実在日付/endDate<date/タイトル欠落/pref-キー不一致/座標範囲/accuracy値/手動-スクレイプID衝突/総数異常減少を**エラー（デプロイ停止）**、長すぎるタイトル・会場欠落・URL形式・OCR疑い等を**警告**として検出。
- 2026-09-23 から前回（git HEAD）の events.json 全体と比較する差分検査を追加（地本件数・重要項目の消失・未終了イベントの消失。判定は `shared/eventRegression.cjs`、詳細は「イベントデータの非退行原則」）。結果は GitHub Actions のジョブサマリにも表で出る。
- deploy.yml / scrape.yml で `npm test` ＋ このチェックが通った場合のみデプロイ。

### 主な環境変数（GitHub Secrets → デプロイ時に Cloudflare Workers のシークレットへ同期）
- 認証: `ADMIN_ACCOUNTS_B64`（base64 JSON配列: `{user,pass,organization|pref,office,role,displayId,enabled,sessionVersion}`。`pass` は `scryptc$`／旧 `scrypt$`。デプロイ時に `scryptc$` へ変換して送る）, `ADMIN_SECRET`（旧共通PW・既定無効。`LEGACY_ADMIN_SECRET=true` の時のみ有効。office ロールは `office` 必須＝未設定だと deny-by-default で操作不可）
- セッション: `ADMIN_SESSION_TTL`(既定28800), `ADMIN_SESSION_IDLE`(既定3600), `SESSION_INSECURE`(ローカルHTTP検証のみ true)
- CSRF: `INTERNAL_API_SECRET`（任意。非ブラウザ正当経路が Origin 無しで状態変更する場合のみ）
- 移行フラグ: `LEGACY_PLAINTEXT_PASSWORDS`(既定true→正式運用前 false), **`LEGACY_HEADER_AUTH`(既定false。2026-08-26 に既定を反転)**, `LEGACY_ADMIN_SECRET`(既定false。ADMIN_SECRET経路を使う移行時のみtrue), `ENABLE_DEV_STAFF`(既定false)
  - ヘッダ認証（`x-admin-user`/`x-admin-pass` を毎リクエストに付ける旧方式）を既定で許すと、**ログイン画面のロック（回数制限・指数バックオフ）を通らずに管理APIへ資格情報を投げ続けられ、総当りが実質無制限になる**。管理画面はセッション Cookie のみを使うため通常運用では不要。移行で必要な場合だけ `true` にする。
- 監査: `AUDIT_MAX`(既定5000)
- 既存: `KV_REST_API_URL`/`KV_REST_API_TOKEN`(Upstash), `NOTIFY_SECRET`, `NTFY_ADMIN_TOPIC`（`NTFY_BUG_TOPIC` は廃止）, `VERCEL_*`, OCR各種, `SITE_URL`

## エラー発生時の対処ガイド

エラーの種類ごとの診断・修正手順。**いずれの場合も、データの修正は必ず一次ソース照合（上記必須手順）を踏むこと。**

### 1. アプリが白画面・「表示中に問題が発生しました」が出る
ErrorBoundary（`src/components/ErrorBoundary.jsx`）のフォールバックが出た場合、カード描画エラーが起きている。
1. ブラウザの DevTools コンソールで `[ErrorBoundary]` のスタックトレースを確認
2. 原因は大抵 events.json の想定外データ。`node scripts/check-event-titles.mjs` で形状検証
3. `useEvents.js` の `normalizeEvent` が防げなかったパターンなら、normalizeEvent に防御を追加
4. 再現確認: `npm run build && npx vite preview` → Playwright で `pageerror` / `console.error` を収集して描画確認

### 2. イベントデータの異常（名前・日付・場所の誤り、重複）
1. **切り分け**: `git show <前回コミット>:public/data/events.json` と比較し「前回データ維持」か「毎回生成」かを特定（原因経路が絞れる）
2. **一次ソース照合**: チラシ・掲載ページの実物で正しい値を確認
3. **恒久対策**: `shared/titleQuality.cjs` にパターン追加＋テスト（`npm test`）
4. **既存データ修正**: titleQuality を使うスクリプトで events.json を直接修正 → `node scripts/generate-events-html.mjs` → commit/push（deploy.yml が自動デプロイ）

### 3. スクレイプ失敗・イベント数急減（ntfy アラート）
1. GitHub Actions のログで失敗した地本・ステップを特定（`gh run view <run-id> --log`）
2. 地本サイト側の構造変更ならパーサー修正。ボット確認画面（Cloudflare）で取れないときは**回避しない**（前回データが引き継がれる。
   運営画面の手動登録で補い、続くなら地本に相談する。上記「公式サイトへのアクセスの決めごと」）
3. **データが消えた場合の復元**: `git show <正常だったコミット>:public/data/events.json > public/data/events.json` → HTML再生成 → commit/push
4. イベントが全て消える事故の典型は「過去日付フィルター」（writeOutput）。日付生成ロジックと今日の日付の関係を確認

### 4. デプロイ失敗・サイトに反映されない
1. `gh run list --workflow=deploy.yml --limit 3` で状態確認。push 後に deploy.yml が発火するのは `src/` `public/` 等の変更時のみ
   - サイト全体が 402・1027 等で止まったら、ホスティングの無料枠の超過を疑う（2026-12-19 Vercel 402 `DEPLOYMENT_DISABLED`）。
     Cloudflare では Worker の1日10万回の上限（`run_worker_first` に静的パスが紛れていないか）を確認する
2. 手動デプロイ: `gh workflow run deploy.yml`
3. 反映が遅い場合はキャッシュを考慮して数分待つ（events.json は CDN が `s-maxage=600`＝10分、Service Worker は NetworkFirst で通常は常に取りに行き、失敗時のみ最大30日の保存分を返す）

### 5. OCR 関連の不調
- `pdf-parse` は **v2（クラスAPI: `new PDFParse({data})` → `getText()`/`getScreenshot()`）**。v1 の関数形式で呼ぶと常に失敗し OCR API に流れてクォータを浪費する
- OCR クォータ枯渇時は無料ローカル（Tesseract/RapidOCR）のみで動作する設計。`hasAnyOcrEngine()` と各 API キーの設定を確認
- 同一アセットの再OCRは `scraper/ocr-cache.json`（GitHub Actions cache）で防止。キャッシュ破損時は Actions の cache を削除して再実行

### 6. 準備段階（apt・Chromium）で落ちる（stage=setup）
- 2026-11-11 23:38 JST の回は Ubuntu のパッケージミラーの名前解決ができず、`apt-get install tesseract-ocr …` で11分待った末に
  exit 100 で落ち、スクレイプ本体に入らなかった（当時は stage=unknown）。
- 現在は **apt を共通アクションだけが呼ぶ**: `.github/actions/install-ocr-packages`（.deb を Actions cache から
  ネット不要で入れる → 駄目ならミラーの名前解決を確かめて時間の上限つきで取得 → それでも駄目なら `::warning::` で**続行**）、
  `.github/actions/install-playwright-chromium`（Chromium が起動できればシステム依存の apt を呼ばない）。
- ⚠️ ワークフローに裸の `apt-get install tesseract…` や `playwright install --with-deps` を書き戻さないこと（`shared/ciSetup.test.cjs` が検出）

### 6.5 ジョブが180分で打ち切られる（通知の待ちすぎ）
- 2026-12-03 05:33 JST の回は、ntfy の1日の送信上限（429）に当たった管理者通知で curl が `Retry-After`（数時間）に従って待ち続け、
  スクレイプ自体は終わっていたのに上限180分で打ち切られ、結果が公開されなかった。
- ワークフローの curl の `--retry` には必ず `--retry-max-time 60` を付ける（`shared/ciSetup.test.cjs` が検出）

### 7. push が rejected になる
スクレイプの自動コミットと競合している。`git pull --rebase origin master` → `git push`（生成データの競合は `-X theirs` で最新を正とする）

## MCP ツール活用ガイド

このプロジェクトでは以下の MCP サーバーを設定済み（`~/.claude/settings.json`）:

### fetch — ウェブページ取得
- 地本サイトの HTML 構造調査
- 新しい都道府県パーサー開発時のソース確認
- `fetch` ツールで任意の URL を取得してパーサーを書ける

### github — GitHub リポジトリ操作
- Actions ワークフローの実行状況確認
- Issues / PR の作成・管理
- スクレイプ失敗の通知ログ確認
- リポジトリ: `github.com/<owner>/jsdf-chiiki-events`

### playwright — ブラウザ自動操作
- JavaScript レンダリングが必要なページのスクレイプ調査
- 新パーサー開発時の動的コンテンツ確認
- ローカルでの E2E 動作検証

## SEO 構成

### イベント個別ページ（`/event/<id>`。2026-11-23 導入）
URL は従来どおり。`middleware.js`（Edge）が `index.html` に **title・説明・canonical・robots・構造化データ（Event＋BreadcrumbList）・
JS なしでも読める本文**を差し込む。中身は **`shared/eventPage.cjs` が唯一の出どころ**（`shared/eventPage.test.cjs`）。
- 本文（`<main id="ssr-event">`）は同意画面の間は残し、アプリ本体を描画した時点で `App.jsx` が外す（同じ情報を詳細画面が出す。
  詳細画面の「関連するイベント」「最終確認」も同じ関数 `relatedEvents` を使う）。検索エンジン向けだけの隠し本文にしないこと
- 公開データに無い ID は **404**。`manual-*` は `/api/manual-events` を最後まで読めた（応答の `complete: true`）のに無いときだけ 404
  （削除済み・下書き。CDN の遅れに合わせて404のキャッシュは60秒）。読めなかったとき・events.json が取れないときは判断せず素通し
  （以前は `manual-*` を常に素通しし、削除済みの URL が 200＋index のソフト404になっていた。2026-11-27）
- ⚠️ **自動収集イベントの ID は前回のものを引き継ぐ**（`shared/eventIdContinuity.cjs`。2026-11-27）。取得経路（HQチラシ探索 `-off-`／
  募集案内所巡回 `-office-`）やタイトルの読み方で同じイベントの ID が回ごとに入れ替わり、sitemap に載せた URL が次の回に404になっていた
  （Search Console「見つかりませんでした（404）」の主因。履歴35回で未終了イベントの ID 消失 38件→10件）。同じ地本・同じ開催日・
  同名（8文字以上の包含も可）・会場が矛盾しない・開始時刻が矛盾しない（両方書かれていて違えば別の回）・1対1 のときだけ引き継ぐ。経路の判定は ID の接頭辞ではなく `source_path`（`hq_flyer`/`office`）で行う
- **検索対象（index）**: 品質判定（`isEligibleForStructuredEvent`）を通り、終了前・公式URLあり・ファイル名の日付と開催日が9か月以上ずれていない
  （`hasDateStampConflict`。過年度資料・誤読対策）・300日以上先なら題名かURLにその年の記載がある（`isUnverifiedFarFuture`。2026-11 茨城で
  同じ演奏会が 2026-12-19 と 2027-12-19 の2件あった）。それ以外は `noindex, follow`
- **sitemap** には index のもののうち**今日で終わらないもの**だけ載せる（`isSitemapEvent`。今日で終わるものは日付が変わると noindex になり、
  次に作り直すまで「sitemap にあるのに noindex」になっていた。実測で毎回1〜9件）
- **公式URL（`url`）が無いイベント**は、スクレイパーがイベントを読み取ったページ（`fetchHtmlPref` の取得先）を `source_page` に残し、
  writeOutput が url が空のときだけ url にする（`markSourcePage`。2026-11-27）。⚠️ 取得直後に `ev.url` へ入れないこと（愛知は ev.url を詳細ページとして開く）。
  長野・秋田（Google カレンダーの公開 iCal）は、そのカレンダーの公開ページ（`googleCalendarPageUrl`＝`calendar.google.com/calendar/embed?src=…`）を取得元にする。
  秋田は2つのカレンダーのうち実際にイベントを載せていた方（2つ目は 2026-11 時点で iCal 404・公開ページ 401 の非公開）。募集案内所巡回は対象外
- ID の引き継ぎ導入前に入れ替わって消えた旧URLのうち、同じイベントと確認できた2件は middleware が今のURLへ 301（`LEGACY_EVENT_ID_ALIASES`。
  転送先が公開データから外れれば 404）。新しい入れ替わりは ID の引き継ぎが防ぐので、ここへは足さない
- **Event 構造化データ**は index の条件＋会場名が実在（掲載元の案内所名の代用でない）＋**開催地の都道府県が決まる**ときだけ。
  開催地は 住所欄 → 既知の駐屯地・基地（`src/data/jsdfFacilities.js`）→ 座標の検索結果 の順。⚠️ 地本の担当県で埋めない
  （座標の「会場名」検索は地本の県名を前置しているため、会場名に別の県名・「県の」断片があるときは使わない）
- ⚠️ **推測で出さない**（すべて資料に書かれた値だけ。Search Console の推奨項目の警告（重大ではない）はこの方針で残る）:
  - `offers`: 「入場無料・参加無料」等なら `price: 0`、「参加料500円」のように料金の項目名と金額があり文中の金額が1種類だけなら
    その金額（`explicitPaidPrice`）。無料と有料が両方読める・金額が複数（大人/子ども・前売/当日）なら出さない。
    `offers.url` は出さない（Google は「チケットを購入できるページ」を求めるが、地本の告知ページはそれに当たらない）。
    `availability`（受付状況）も出さない（受付終了の自動判定は「定員になり次第受付終了」を終了と誤判定した実例がある。2026-11-27）。`validFrom` も出さない
  - `organizer`: 資料に「○○主催」「主催：○○」と明記され、名前が組織名の形で1つだけのとき（`explicitOrganizer`）。掲載元の地本・案内所で代用しない
  - `performer`: **イベント名に特定できる音楽隊名**があり、題名が演奏・公演を示すときだけ（`explicitPerformers`。「第10音楽隊見学ツアー」・
    「自衛隊音楽隊」のような総称・備考・種目からは出さない）
  - `image`: 出さない。チラシは権利を確認できず、自動生成の OGP（文字だけのカード・1200×630）はイベントを表す画像でなく推奨の縦横比とも合わない。
    出すなら運営が登録した権利確認済みの画像（`shared/eventImages.cjs`）を公開画面に表示し始めてから（`EVENT_IMAGES_ENABLED`・画像配信API・幅720px以上）
  - 2026-11-27 時点、organizer・performer・有料料金の候補は公式URLが無く noindex のイベントにしか無かった（取得元URLの補完で次回から対象になる）
- ⚠️ **一覧ページ（events.html・県別・種目別）には Event を置かない**（1イベント1ページ。テストが検出する）。一覧のイベント名は個別ページへ内部リンク
- sitemap の `lastmod` は「中身が変わった日」。一覧ページはページごとの中身の要約を `data/seo-lastmod.json`（scrape.yml がコミット）に残し、
  変わったときだけ日付を進める。個別ページは `eventLastmod`（初回掲載・照合・開催状況の更新・変更登録の最新日）。changefreq/priority は出さない
- `/topics/weekend.html`（今週末）と events.html の「新着（直近3日）」は毎回作り直す。今週末の定義は `weekendRange`（画面の絞り込みと共有）
- ⚠️ **検索エンジン向けだけの隠しコンテンツを作らない**。`index.html` の「画面外に隠した内部リンク集（#seo-footer）」は 2026-11-23 に削除し、
  代わりに一覧画面の末尾へ利用者にも見える「Web版」リンク（都道府県別の一覧・今週末・参加ガイド）を置いた

### 一次ソースで照合済みの追加イベント（2026-11-23 導入）
地本サイトに載らない基地主催の航空祭などは `data/verified-events.json` に登録し、スクレイパーが `writeOutput` の直前に合流させる
（`shared/verifiedEvents.cjs`。整形・検疫・重複統合・終了後の削除はそのまま通る。`source_type: verified_source`）。
- ⚠️ 入れてよいのは**一次ソース（基地の公告・告知 PDF 等）を実際に読み、日時・会場の記載を引用できるもの**だけ。
  `evidence`（出典URL・引用・確認日）が無いものはテストと合流処理が弾く。evidence は公開データに出さない
- ニュース記事・検索結果の要約・例年の時期からの推測では入れない。**ボット確認画面を回避して取得しない**
  （2026-11-23 時点で mod.go.jp の基地の HTML ページは 403。PDF は通常の取得で読めるものがある）
- 公式の url には、出典が調達の公告 PDF の場合でもイベントの案内ページを入れる（公告 PDF は `isNonEventDocument` に当たる）

### 主要イベントの掲載漏れ検出（2026-11-23 導入）
`shared/majorEvents.cjs` の監視リスト（航空祭・音楽まつり等）と公開データ・運営側アーカイブを突き合わせ、例年の時期なのに本体が無いものを
`scripts/check-major-events.mjs` が実行サマリと `::warning::` に出す（scrape.yml。ジョブは落とさない。管理者通知は朝の回だけ）。
⚠️ 監視リストの `months` は内部の目安。**日付・会場を公開データに出さない**（運営が公式ページで確かめて手動登録する）。
基地の公式イベント一覧（航空自衛隊 `mod.go.jp/asdf/event/`）は Cloudflare の確認画面で自動取得できない（回避しない）。

| 要素 | 内容 |
|------|------|
| **Google Search Console** | 登録済み・サイトマップ送信済み（2026/05/17）|
| **sitemap.xml** | スクレイプ毎に自動更新（トップ・events.html・都道府県別ページ含む）|
| **JSON-LD（Event スキーマ）** | イベント個別ページ（`/event/<id>`）だけ。一覧ページはパンくず・FAQ のみ |
| **canonical タグ** | index.html・events.html・各都道府県ページに設定済み |
| **Twitter Card** | 全静的ページに設定済み |
| **都道府県別ページ** | `/events/<pref>.html` 形式・スクレイプ毎に自動生成 |
| **vercel.json rewrite** | `sitemap.xml`・`events/`・`data/`・`robots.txt`・`google*` を除外設定済み |

### generate-events-html.mjs の出力物
`node scripts/generate-events-html.mjs` を実行すると以下が生成される:
- `public/events.html` — 全イベント一覧（JSON-LD・canonical・Twitter Card付き）
- `public/events/<pref>.html` — イベントがある都道府県分（JSON-LD・canonical付き）
- `public/topics/<種目>.html`・`public/topics/weekend.html`・`public/guide.html`
- `public/sitemap.xml` — 全URL（検索対象のイベント個別ページを含む）と lastmod
- `data/seo-lastmod.json` — lastmod の根拠（ページごとの中身の要約）

## 3D隊舎（試験公開・`/corridor/`）（2026-09-25 追加）

ホーム画面ヘッダー／PC サイドナビの「地本イベントナビ」の文字を押すと、新しいタブで
`/corridor/index.html`（`src/config.js` の `CORRIDOR_TRIAL_URL`）が開く。
中身は別プロジェクト `corridor-site`（Three.js + GSAP）の**ビルド成果物**で、このリポジトリではソースを持たない。

- **更新手順**: corridor-site で `npm run build:corridor`（`--base /corridor/`）→ `dist-corridor/` の中身で
  `public/corridor/` を丸ごと置き換える（古いハッシュ名のファイルを残さない）→ 本リポジトリで build / test
- 除外設定（どれか1つでも抜けると `/corridor/` がアプリ本体や 404 画面になる／全員に先読みされる）:
  - `vercel.json` の SPA rewrite 除外に `corridor`（`/corridor/assets/*` は immutable キャッシュ）
  - `src/sw.js` の NavigationRoute `denylist` に `/^\/corridor(\/|$)/`
  - `vite.config.js` の `injectManifest.globIgnores` に `corridor/**`（約0.9MB を precache しない）
- 新しいタブで開くのは、iPhone のホーム画面アプリに戻るボタンが無く、同じ画面で開くと戻れないため
- 試験公開のため corridor-site 側の `index.html` に `noindex, nofollow` を入れてある（sitemap にも載せない）
- 端末への保存・外部送信は無い（プライバシーポリシーの記載は不要。追加するなら規約改定手順に従う）

## 更新ノートの運用ルール

設定画面に表示される更新ノート（`src/constants/updates.js`）の管理ルール。

### 記載タイミングと書き方（規模ごと）
利用者に影響がある更新は、規模に応じて以下のように記載する（ユーザー確認は取らず自動で行い、`package.json` のバージョンも上げる）。

| 規模 | 動かす桁 | 記載 |
|------|----------|------|
| **大型修正** | 1桁目 | **内容を記載**（何がどう変わったか） |
| **中型修正**（feature） | 2桁目 | **内容を記載**（何がどう変わったか） |
| **小型修正**（improvement/fix） | 3桁目 | **内容は省略して簡潔に記載**（例: 「軽微な修正」「表示の調整」など） |

- **利用者に影響しない裏側の変更は記載しない**（バージョンも上げない）: スクレイパー内部改修・OCRツールの追加/差し替え・パーサーのリファクタ・Cloudflare回避調整・CI設定・デバッグスクリプト等、画面・表示・取得情報が変わらないもの。
- 判断基準: まず「利用者に影響するか」。影響しない裏側なら不記載。影響するなら規模に応じて、大/中は内容を記載・小は「軽微な修正」等で簡潔に記載。
- 本文は原則1つの短文にまとめ、詳しい操作手順や実装経緯は更新ノートに載せない。機種制限・再設定など利用者に必要な補足は短く残す。
- **書き方（トーン）は「〜しました。」の丁寧な文体に統一する**（2026-10-29 に運営者の指示で全件を体言止めから変更）。例: 「イベント詳細に開催日の天気予報を追加しました。」「表示を調整しました。」「イベント情報を修正しました。」
  体言止め（「〜を修正。」）は使わない。括弧での長い補足、地域名・件数などの細部（小型修正）は書かない。補足が要るときだけ `note` に1文（「〜です。」「〜してください。」の丁寧な文体）。
- 運営画面だけの変更（運営者しか見ない画面）は利用者に影響しないため記載しない。

### バージョン番号ルール（各桁＝累積回数のカウンタ）
バージョンは `大きな更新の累計回数 . 中くらいの更新の累計回数 . 軽微な更新の累計回数`。
**標準 semver のような繰り上げはしない**（中くらいが18回なら `X.18.Y` のように桁が10を超えてよい）。

| 規模 | 動かす桁 | 該当する更新ノート `type` | 例 |
|------|----------|---------------------------|----|
| **大きな更新** | 1桁目 +1 | （大規模時のみ・稀） | アプリ全体の刷新・破壊的変更・主要機能の大規模追加 |
| **中くらいの更新** | 2桁目 +1 | `feature` | 新機能・対応範囲の拡大（新しい都道府県/データ源の追加、画面・機能の追加） |
| **軽微な更新** | 3桁目 +1 | `improvement` / `fix` | バグ修正・表記調整・小さなUI改善など |

- 各桁は独立したカウンタ。例: 大3回・中18回・軽4回なら `3.18.4`。
- 上位桁を増やしても下位桁はリセットしない（中を+1しても軽の回数はそのまま）。
- 1回のコミットに複数変更があるときは、各変更を個別エントリにして、その時点までの累積を反映した `version` を各エントリへ付ける（実施順に下位桁から積み上げる）。`package.json` はバッチ適用後の最終値にする。

### 追加手順
1. `src/constants/updates.js` の `UPDATE_NOTES` 配列の**先頭**に追加（新しい順）
2. `package.json` のバージョンを規模に応じて上げる
3. 追加した各エントリの `version` を `package.json` と一致させる
4. ビルド確認 → コミット → push → デプロイ

```js
// src/constants/updates.js の例
{
  date:    'YYYY-MM-DD',
  version: '1.X.Y',
  type:    'feature',  // 'feature' | 'fix' | 'improvement'
  content: '変更内容の説明',
},
```

## よくある作業

### 新しい都道府県パーサーを追加
1. `scraper/parsers/<pref>.js` を作成（既存パーサーを参照）
2. `scraper/index.js` の `URLS` と呼び出し部分に追加
3. `src/data/regionMap.js` の `SUPPORTED_PREFECTURES` と `PREFECTURE_TO_REGION` に追加

### カテゴリルールを修正
- `scraper/parsers/utils.js` の `guessCategory()` を編集
- `public/data/events.json` の既存データも手動修正が必要な場合あり

### emblem 重複チェック
```bash
cd /c/Users/user/jsdf-chiiki-events
node -e "
const { PREFECTURE_INFO } = require('./src/data/regionMap.js');
// ESM なので直接実行不可 — ブラウザ DevTools で確認すること
"
```
→ ブラウザの DevTools コンソールで `PREFECTURE_INFO.map(p=>p.emblem)` を確認

### GitHub Actions 手動実行
GitHub リポジトリ → Actions → 「スクレイピング & データ更新」→ Run workflow
