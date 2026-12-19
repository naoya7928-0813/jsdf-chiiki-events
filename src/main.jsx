import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// フォントはセルフホスト（Google Fonts への外部接続を廃止。CSP縮小・読み込み安定化）
import '@fontsource-variable/noto-sans-jp';
import '@fontsource-variable/noto-serif-jp';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { installHScrollFade } from './utils/hscrollFade';
import { injectGlobalStyles } from './globalStyles';
import { recoverFromChunkError } from './utils/lazyChunk';
import { reloadOnServiceWorkerUpdate } from './utils/swUpdate';

// ─── グローバルスタイル（公開/運営で共通） ──────────────────────
injectGlobalStyles();

// ─── 計測 ──────────────────────────────────────────────
// アクセス解析は使っていない（2026-12-19 の Cloudflare 移行で Vercel Analytics / Speed Insights を廃止。
// 使い始めるときはプライバシーポリシーの改定と LEGAL_VERSION の更新が必要）

// vite-plugin-pwa が registerType:'autoUpdate' で SW を自動登録するため手動登録は不要

// 古い app shell が残ったクライアント（主にインストール済み PWA）はデプロイ後に
// 消えた旧チャンクを要求して失敗する。preload 段階で気付いた場合もここで復旧する。
window.addEventListener('vite:preloadError', (e) => {
  if (recoverFromChunkError()) e.preventDefault();
});

// デプロイ後に古い画面（precache の index.html）が残らないようにする。
// ホーム画面アプリは閉じても裏で残るため、画面に戻ったときにも新しい版を確かめて読み直す。
reloadOnServiceWorkerUpdate();

installHScrollFade();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
