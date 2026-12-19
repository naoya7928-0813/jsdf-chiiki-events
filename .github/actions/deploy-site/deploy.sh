#!/usr/bin/env bash
# サイトの本番デプロイ（.github/actions/deploy-site/action.yml から呼ぶ）。
# 一時的な通信断はリトライで吸収する（同じコミットの再デプロイは冪等）。
set -uo pipefail

retry() {
  local label="$1"; shift
  local attempts=3
  for i in $(seq 1 "$attempts"); do
    if "$@"; then return 0; fi
    if [ "$i" -lt "$attempts" ]; then
      local wait=$((i * 60))
      echo "::warning::${label}に失敗（試行 ${i}/${attempts}）。通信の一時障害の可能性。${wait}秒後に再試行します。"
      sleep "$wait"
    fi
  done
  echo "::error::${label}に失敗しました（${attempts} 回試行）"
  return 1
}

# シークレットに改行が混入していると CLI が拒否するため除去する（VERCEL_TOKEN で実際にあった）
clean() { printf '%s' "$1" | tr -d '\r\n'; }

if [ -n "${CF_TOKEN:-}" ]; then
  echo "target=cloudflare" >> "$GITHUB_OUTPUT"
  export CLOUDFLARE_API_TOKEN="$(clean "$CF_TOKEN")"
  export CLOUDFLARE_ACCOUNT_ID="$(clean "${CF_ACCOUNT:-}")"

  # Cloudflare はこのジョブでビルドした dist/ をそのまま配信する（Vercel は向こうでビルドしていた）
  if [ ! -x node_modules/.bin/wrangler ]; then npm ci --no-audit --no-fund || exit 1; fi
  if [ ! -f dist/index.html ] || [ ! -f dist/_headers ]; then npm run build || exit 1; fi

  retry "Cloudflare へのデプロイ" npx wrangler deploy || exit 1

  # 秘密の設定を GitHub の Secrets から写す（空のものは写さない＝Cloudflare 側で直接設定した値を消さない）
  SECRETS_JSON=$(node -e '
    const { execFileSync } = require("node:child_process");
    const out = {};
    const pick = (name) => { const v = String(process.env["S_" + name] || "").replace(/[\r\n]/g, ""); if (v) out[name] = v; };
    ["ADMIN_SECRET","NOTIFY_SECRET","KV_REST_API_URL","KV_REST_API_TOKEN","VAPID_PUBLIC_KEY","VAPID_PRIVATE_KEY","VAPID_EMAIL","VIEW_HASH_SALT"].forEach(pick);
    const acc = String(process.env.S_ADMIN_ACCOUNTS_B64 || "").replace(/[\r\n]/g, "");
    if (acc) {
      // 旧形式 scrypt$ をブラウザで鍵を作る形式 scryptc$ へ（サーバーで scrypt を計算すると無料プランの10ミリ秒を超える）
      out.ADMIN_ACCOUNTS_B64 = execFileSync("node", ["scripts/admin-accounts.mjs", "convert"],
        { env: { ...process.env, ADMIN_ACCOUNTS_B64: acc }, stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
    }
    process.stdout.write(JSON.stringify(out));
  ') || { echo "::error::秘密の設定の準備に失敗しました"; exit 1; }
  NAMES=$(printf '%s' "$SECRETS_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(Object.keys(JSON.parse(s)).join(", ")||"なし"))')
  if [ "$NAMES" != "なし" ]; then
    echo "秘密の設定を写します: ${NAMES}"
    bulk_put() { printf '%s' "$SECRETS_JSON" | npx wrangler secret bulk; }   # 再試行のたびに標準入力から渡し直す
    retry "秘密の設定の反映" bulk_put || exit 1
  fi
  unset SECRETS_JSON
  exit 0
fi

if [ -n "${VTOKEN:-}" ]; then
  echo "target=vercel" >> "$GITHUB_OUTPUT"
  CLEAN_TOKEN="$(clean "$VTOKEN")"
  ARGS=()
  if [ -n "${S_ADMIN_SECRET:-}" ]; then ARGS+=(-e "ADMIN_SECRET=${S_ADMIN_SECRET}"); fi
  if [ -n "${S_ADMIN_ACCOUNTS_B64:-}" ]; then ARGS+=(-e "ADMIN_ACCOUNTS_B64=${S_ADMIN_ACCOUNTS_B64}"); fi
  retry "Vercel へのデプロイ" npx vercel --prod --token "$CLEAN_TOKEN" "${ARGS[@]}" || exit 1
  exit 0
fi

echo "::error::デプロイ先の認証情報がありません（CLOUDFLARE_API_TOKEN か VERCEL_TOKEN を GitHub の Secrets に設定してください）"
exit 1
