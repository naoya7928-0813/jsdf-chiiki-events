// 運営者専用ページ（/admin.html）のエントリ。公開アプリ(/)とは別口。
// 中身は公開サイトの完全コピー（App）を「運営者モード」で起動したもの。
//  - 開いた時点でログイン必須
//  - 下部ナビに「管理」タブ（イベント追加・修正／下書き／変更履歴／CSV等）
//  - イベント詳細に編集ボタン
// 公開アプリ(/)にはこれらの機能・コードは一切含まれない（App に operator を渡さないため）。
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// フォントはセルフホスト（公開アプリと同一。Google Fonts への外部接続なし）
import '@fontsource-variable/noto-sans-jp';
import '@fontsource-variable/noto-serif-jp';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { injectGlobalStyles } from './globalStyles';
import { recoverFromChunkError } from './utils/lazyChunk';
import { reloadOnServiceWorkerUpdate } from './utils/swUpdate';

// 公開アプリと同じグローバルCSS（CSS変数・リセット）。配色/ダークモードは
// App 内で localStorage(jsdf-scheme / jsdf-dark) から復元するため、見た目は完全に揃う。
injectGlobalStyles();

// 公開側 main.jsx と同じ復旧処理。運営サイトも lazy チャンク（AdminScreen 等）を
// 使うため、古い app shell が消えた旧チャンクを要求した場合はここで取り直す。
window.addEventListener('vite:preloadError', (e) => {
  if (recoverFromChunkError()) e.preventDefault();
});

// デプロイ後に古い運営画面（precache の admin.html）が残らないようにする。
// ホーム画面アプリは閉じても裏で残るため、画面に戻ったときにも新しい版を確かめて読み直す
// （編集途中は内容を消さないよう、自動では読み直さず画面下の案内を出す）
reloadOnServiceWorkerUpdate({
  message: '運営画面の新しい版があります。保存してから読み直してください。',
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App operator />
    </ErrorBoundary>
  </StrictMode>
);
