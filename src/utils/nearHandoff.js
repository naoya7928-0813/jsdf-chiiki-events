// 「窓口検索」で取った現在地を、イベント一覧の「現在地から近い順」へ渡すための受け渡し口（2026-12-06）。
// 位置情報をもう一度許可してもらわずに済むようにする。メモリ上に置くだけで、保存・送信はしない
// （ページを読み直せば消える）。一覧が描画されたら clearPendingNearOrigin で消す。
let pending = null;

export function setPendingNearOrigin(origin) {
  pending = origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)
    ? { lat: origin.lat, lon: origin.lon } : null;
}

export function peekPendingNearOrigin() {
  return pending;
}

export function clearPendingNearOrigin() {
  pending = null;
}
