// ─── 保存していない入力があるか（新しい版への自動の読み直しを止めるため） ───
// 運営画面で入力途中に読み直すと内容が消える。画面側が「保存していない入力がある」
// ことをここへ知らせ、swUpdate.js は無いときだけ自動で読み直す（あるときは案内を出す）。
let unsaved = false;

export function setHasUnsavedInput(value) { unsaved = !!value; }

export function hasUnsavedInput() {
  if (unsaved) return true;
  // カーソルのある入力欄に文字が入っている間も、入力の途中とみなす
  // （空の欄にカーソルがあるだけ＝ログイン画面の自動フォーカス等は止めない）
  const el = typeof document !== 'undefined' ? document.activeElement : null;
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
  return String(el.value ?? '').trim() !== '';
}
