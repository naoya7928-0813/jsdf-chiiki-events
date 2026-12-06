// 横スクロールの列（.jsdf-hscroll）の端のぼかしを、スクロール位置に合わせて付け替える（2026-12-06）。
// 先頭では右だけ、途中では左右、末尾では左だけ。続きが無い側をぼかすと最後のチップが読みにくくなるため。
// scroll はバブリングしないので document の capture で拾う（列ごとに ref やリスナーを持たせない）。
export function hscrollFadeState(el) {
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 4) return 'none';
  const left = el.scrollLeft > 4;
  const right = el.scrollLeft < max - 4;
  return left && right ? 'both' : left ? 'left' : right ? 'right' : 'none';
}

export function installHScrollFade(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return () => {};
  const pending = new Set();
  let raf = 0;
  const flush = () => {
    raf = 0;
    for (const el of pending) {
      const s = hscrollFadeState(el);
      if (el.dataset.fade !== s) el.dataset.fade = s;
    }
    pending.clear();
  };
  const onScroll = (e) => {
    const el = e.target;
    if (!el || !el.classList || !el.classList.contains('jsdf-hscroll')) return;
    pending.add(el);
    if (!raf) raf = requestAnimationFrame(flush);
  };
  doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
  return () => doc.removeEventListener('scroll', onScroll, { capture: true });
}
