# Cloudflare への移行手順（2026-12-19）

2026-12 に Vercel の無料プラン（Hobby）の使用量上限を超え、アカウント全体が停止された（全ページが HTTP 402 `DEPLOYMENT_DISABLED`）。
これを受けて、**Cloudflare Workers の無料プラン**へ移す。費用はかからない。

## 無料プランの制約と、この作りでの対策

| 制約（Workers 無料プラン） | 対策 |
|---|---|
| Worker の実行は1日10万回まで | 画面・events.json・静的HTML・画像は **Worker を通さず配信**（回数に数えない・無制限）。Worker を通すのは API・イベント個別ページ・画面のURLだけ（`wrangler.jsonc` の `run_worker_first`） |
| 1回の処理（CPU）は10ミリ秒まで | シェア画像の生成（旧 `/api/og`）は廃止し、サイト共通の画像にした（タイトル・説明はイベントごと）。管理者ログインはブラウザ側で鍵を作り、サーバーは軽い照合だけ（`scryptc`）。通知の一斉送信は8件ずつ小分け（`scripts/send-web-push.mjs`） |
| Worker はファイルを読めない | 運営画面の「過去イベント」が読むアーカイブは `dist/_internal/` に同梱し、外からは 404、内部からだけ読む |

- 1日10万回を超えた場合: 静的ファイル（画面本体・一覧データ）は引き続き表示される。止まるのは API（天気・閲覧数・通知登録・運営画面）とイベント個別URLの直接表示。
- 実測（ローカルの Cloudflare 実行環境 `wrangler dev`）: 画面・個別ページ・運営ログイン・運営API・通知の小分け送信・過去イベントの読み込みが動くことを確認済み。

## 構成

```
cloudflare/worker.js       … 入口（振り分け・配信ヘッダー・自サイト宛て fetch の内部処理）
cloudflare/nodeAdapter.js  … api/*.js（Vercel の req/res 形式）を Workers で動かす変換層
wrangler.jsonc             … Cloudflare の設定（静的配信・Worker を通すパス・本番の印）
scripts/prepare-cloudflare.mjs … ビルドの最後に dist/_headers と dist/_internal/ を作る
.github/actions/deploy-site/   … デプロイ（CLOUDFLARE_API_TOKEN があれば Cloudflare、無ければ Vercel）
```

- 配信ヘッダー（CSP 等）の唯一の出どころは引き続き `vercel.json` の `headers`（`shared/hostHeaders.cjs` が `_headers` と Worker の応答の両方へ写す）。
- Vercel 用のファイル（`vercel.json`・`middleware.js`・`api/`）は残してある。`CLOUDFLARE_API_TOKEN` を消せば従来どおり Vercel にデプロイされる（切り戻し用）。

## 運営者がやること

### 1. Cloudflare のアカウントと API トークンを作る
1. https://dash.cloudflare.com/sign-up で無料アカウントを作る。
2. 右上のアカウント → **Account API Tokens**（または「My Profile → API Tokens」）→ **Create Token** → テンプレート **「Edit Cloudflare Workers」** を使う → 作成。表示されたトークンを控える（1回しか表示されない）。
3. ダッシュボードのトップ（Workers & Pages の画面右側など）にある **Account ID** を控える。

### 2. GitHub の Secrets に登録する
リポジトリ → Settings → Secrets and variables → Actions → New repository secret。

| 名前 | 値 | 必須 |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | 手順1-2 のトークン | ✓ |
| `CLOUDFLARE_ACCOUNT_ID` | 手順1-3 の ID | ✓ |
| `KV_REST_API_URL` | Upstash のデータベースの REST URL | ✓ |
| `KV_REST_API_TOKEN` | Upstash のデータベースの REST トークン（読み書きできる方） | ✓ |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | プッシュ通知の鍵（2026-12-19 に作り直した新しい鍵。下記） | 通知に必要 |
| `VAPID_EMAIL` | 通知の送り主の連絡先（メールアドレス）。無ければサイトの URL を使う | 任意 |
| `VIEW_HASH_SALT` | 閲覧数の重複判定用の任意の乱数（無ければ KV トークンを使う） | 任意 |

- `ADMIN_ACCOUNTS_B64`・`NOTIFY_SECRET` は登録済み。デプロイのたびに Cloudflare へ自動で写す（運営アカウントは自動で新しいログイン形式に変換する。**パスワードは変わらない**）。
- Upstash の値は Vercel のダッシュボード → Storage → 該当のデータベース → 「.env.local」タブ、または Upstash の管理画面で確認できる。
  ⚠️ このデータベースは Vercel 経由で作ったもの。Vercel のアカウントや連携を削除するとデータベースも消える可能性があるので、Vercel 側は消さないこと。
- **プッシュ通知の鍵（VAPID）は作り直した**（2026-12-19。Vercel では「Sensitive」の設定で値を読めず、控えも無かったため）。
  - 新しい鍵を `VAPID_PUBLIC_KEY`・`VAPID_PRIVATE_KEY` に登録する。秘密鍵は公開しない（リポジトリ・チャットに残さない）。
  - 古い鍵で作られた購読には新しい鍵で送れない。そこで:
    - 通知をオンにしていた人が**アプリを開くと、新しい鍵で自動的に登録し直す**（許可は済んでいるのでダイアログは出ない。
      地域・種目の絞り込みとお気に入りの見守りも引き継ぐ。`refreshPushKeyIfRotated`）
    - サーバーは購読に鍵の識別子（`vk`）を保存し、通知の送信時に古い鍵の購読（`vk` が無い・違う）を送らずに削除する
    - 移行後に一度もアプリを開かない人には、届かなくなる（もう一度通知をオンにすれば届く）
  - ⚠️ 鍵を一度登録したら**変えない**。変えると、同じことがもう一度起きる。

### 3. 最初のデプロイ
1. この変更を master に取り込む。
2. GitHub → Actions → 「フロントエンド デプロイ」→ **Run workflow**。
3. 成功すると `https://jsdf-chiiki-events.<アカウント名>.workers.dev` で表示できる（運営画面のログインは本番ドメインからのみ受け付けるため、ここでは試せない）。

### 4. ドメインを Cloudflare に移す
1. Cloudflare → **Add a domain** → `jsdf-chiiki-events.jp` → Free プランを選ぶ。
2. DNS レコードの読み込み結果から、Vercel 用のレコード（`vercel-dns` を含む ALIAS/CNAME・`*`）を**削除**する。
   **`google-site-verification=…` の TXT は残す**（Google Search Console の所有権確認）。
3. 表示された Cloudflare のネームサーバー2つを、ドメインを買った業者の管理画面でネームサーバーとして設定する（`ns1/ns2.vercel-dns.com` から置き換え）。反映まで最大1日（多くは数時間）。
4. Cloudflare でドメインが「Active」になったら、Workers & Pages → `jsdf-chiiki-events` → Settings → **Domains & Routes → Add → Custom domain** → `jsdf-chiiki-events.jp`。
5. `jsdf-chiiki-events.com` も同じく追加し、ネームサーバーを切り替える。.com は .jp への転送だけなので、
   DNS に `A @ 192.0.2.1`（プロキシ有効＝オレンジの雲）を1つ作り、**Rules → Redirect Rules** で
   「すべてのリクエスト → `https://jsdf-chiiki-events.jp` ＋同じパス、308、クエリを保持」を作る（Vercel と同じ動き）。

### 5. 確認
- `https://jsdf-chiiki-events.jp/` ・ `/list` ・ `/events.html` ・ イベント個別ページが表示される。
- 運営画面にログインできる（パスワードは今までと同じ）。
- 次の定期スクレイプ（05:33 / 09:33 / 15:33）の実行サマリで deploy が「成功（cloudflare）」になる。
- 移行が落ち着いたら Workers の設定で `workers.dev` の URL を無効にしてよい（同じ内容の別URLを残さない）。

## 運用で変わること
- 秘密の設定は **GitHub の Secrets だけ**を直せばよい（次のデプロイで Cloudflare に写る）。Cloudflare の画面で直接入れた値も、GitHub 側が空なら上書きされない。
- 運営アカウントの作成・変更は従来どおり `scripts/admin-accounts.mjs`（`encode` の出力を GitHub の `ADMIN_ACCOUNTS_B64` に入れる）。
- アクセス解析（Vercel Analytics / Speed Insights）は廃止した（プライバシーポリシー改定・`LEGAL_VERSION` 2026-12-19）。
- Worker のログは Cloudflare の Workers → `jsdf-chiiki-events` → Logs で見られる（`observability` 有効）。
