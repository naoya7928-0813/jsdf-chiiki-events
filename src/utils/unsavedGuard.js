// ─── 保存していない入力があるか（新しい版への自動の読み直しを止めるため） ───
// 入力途中に読み直すと内容が消える。入力のある画面は useUnsavedInput(dirty) で
// 「保存していない入力がある」ことを知らせ、swUpdate.js は無いときだけ自動で読み直す
// （あるときは画面下の案内を出す）。画面を閉じれば（unmount）自動で外れる。
import { useEffect } from 'react';

const sources = new Set();

export function useUnsavedInput(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const token = {};
    sources.add(token);
    return () => { sources.delete(token); };
  }, [dirty]);
}

export function hasUnsavedInput() {
  if (sources.size > 0) return true;
  // カーソルのある入力欄に文字が入っている間も、入力の途中とみなす
  // （空の欄にカーソルがあるだけ＝ログイン画面の自動フォーカス等は止めない）
  const el = typeof document !== 'undefined' ? document.activeElement : null;
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
  return String(el.value ?? '').trim() !== '';
}
