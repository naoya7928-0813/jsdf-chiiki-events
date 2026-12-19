import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ScreenHeader, F } from './Shared';
import { PREFECTURE_INFO } from '../data/regionMap';
import { fetchOfficesData } from '../hooks/useOffices';
import { facilitiesForPref, AGE_OPTIONS } from '../data/jsdfFacilities';
import { BRANCH_DEFS, normalizeBranches } from '../../shared/branch.cjs';
// 属性タグは公開サイトの絞り込みチップと同じ定義を使う（shared/tags.cjs が唯一の出どころ）
import { TAG_DEFS, normalizeTags, conflictingTags } from '../../shared/tags.cjs';
import PastEventsPanel from './PastEventsPanel';
import PresencePanel from './PresencePanel';
import ReportsPanel from './ReportsPanel';
import EventChangesPanel from './EventChangesPanel';
import EventGuidePanel, { EventGuideEditor, EMPTY_GUIDE_VALUE } from './EventGuidePanel';
import ViewStatsPanel, { EventViewStats } from './ViewStatsPanel';
import EditLogPanel from './EditLogPanel';
import EventImagesPanel from './EventImagesPanel';
import { useIsDesktop } from '../hooks/useBreakpoint';
import { useUnsavedInput } from '../utils/unsavedGuard';
import { swipeDirection, neighborTab } from '../../shared/swipe.cjs';
import { prefFromAdminPath, adminPathFor, adminPageRelation } from '../../shared/adminPref.cjs';
import { isUsableKdf, deriveLoginProof } from '../utils/adminKdf';

// 地本別の運営画面（/admin/<地本>）。URL で権限は広がらない（担当範囲はサーバーがアカウントから決める）
const PAGE_PREF = typeof window !== 'undefined' ? prefFromAdminPath(window.location.pathname, PREFECTURE_INFO) : null;

// 広い画面での本文の最大幅（公開ページと同じ判定・設定でレイアウトを切り替える）。
// デスクトップでは「入力フォーム（左）＋一覧（右）」の2列、それ以外は従来どおり1列。
const CONTENT_MAX = 1180;
const FORM_COL = 560;
// 2列にするのは本文の実幅がこれ以上あるときだけ（フォーム 560 ＋ 一覧 最低約 320 ＋ 間隔）。
// ウィンドウ幅で決めると、1024px（サイドナビ込み）で一覧が約200pxに潰れるため、置かれた場所の実寸で判断する。
const TWO_COL_MIN = 900;

/**
 * 運営者管理画面。
 *  mode='login'  : ログインのみ。成功したら onLoggedIn() で通常サイトへ戻す（#admin 用）
 *  mode='manage' : 管理（イベント追加・修正／下書き確認）。設定の運営者メニューから開く
 * 認証はサーバー側セッション（HttpOnly Cookie）。パスワードは保存も送信もしない。
 */

const CATEGORIES = ['説明会', '採用イベント', '一般公開', '艦艇公開', '体験', '演奏会', '記念行事', '広報活動', '地域参加'];
const APPLY_OPTS = ['', '要予約', '予約不要', '事前申込制', '入場無料', '要問合せ'];
// closed は「受付終了」（申込・受付が終了。イベント自体は開催予定/済み）。公開側 StatusBadge・
// 状態モデル(CLAUDE.md)と表記を統一する。※ 申込締切の「日付」欄(申込締切)とは別概念。
const STATUS_LABEL = { draft: '下書き', published: '公開中', closed: '受付終了', cancelled: '中止', postponed: '延期' };
const STATUS_COLOR = { draft: '#888', published: '#16a34a', closed: '#b45309', cancelled: '#ef4444', postponed: '#7c3aed' };
const ACTION_LABEL = {
  add: '登録', update: '編集', status: '状態変更', delete: '削除', override: '上書き修正', 'override-clear': '上書き取消',
  'event.create': '登録', 'event.update': '編集', 'event.delete': '削除',
  'override.save': '上書き修正', 'override.clear': '上書き取消',
  'auth.login': 'ログイン', 'auth.logout': 'ログアウト', 'audit.read': '監査閲覧',
  'event.guide': 'FAQ・ガイド更新', 'event.change': '変更・中止の登録', 'event.change.notify': '変更の通知', 'event.change.visibility': '変更の公開切替', 'event.change.delete': '変更の取消',
};
const PREF_ENTRIES = Object.entries(PREFECTURE_INFO);
// 認証はサーバー側セッション(HttpOnly Cookie)。localStorage には非機密のアカウント情報のみ保持し、
// パスワードは保存しない。旧キー 'jsdf-admin-auth'(user/pass) は使用を廃止。
const ACCT_KEY = 'jsdf-admin-account';
const WD = ['日', '月', '火', '水', '木', '金', '土'];

const EMPTY = {
  pref: 'tokyo', multiDay: false, date: '', endDate: '', title: '', place: '', address: '',
  timeStart: '', timeEnd: '', category: '広報活動', tag: '', ageRequirement: '', deadline: '', url: '', notes: '',
  // 自衛隊の種別（陸/海/空）。合同開催があるため複数選択できる。
  // 未選択なら保存せず、表示側が文面から推定する（誤った断定より推定に任せる）
  branch: [],
  // 属性タグ（公開サイトの絞り込みチップと同じ8種）。申込要否(tag)とは別物。
  // 未選択なら保存せず、表示側がイベント名・備考から推定する
  tags: [],
  // 天気予報用の座標（任意）。空なら会場名・住所から自動で取得する
  lat: '', lon: '',
};

/**
 * 入力欄の緯度経度を検証して {latitude, longitude} にする。
 * 両方が日本の範囲の数値のときだけ返す（片方だけ・範囲外は無視して自動取得に任せる）。
 */
function manualCoords(form) {
  const lat = Number(String(form.lat ?? '').trim());
  const lon = Number(String(form.lon ?? '').trim());
  if (!String(form.lat ?? '').trim() || !String(form.lon ?? '').trim()) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < 20 || lat > 46 || lon < 122 || lon > 154) return null;   // 日本の範囲外は誤入力とみなす
  return { latitude: lat, longitude: lon };
}

// 天気用座標の精度（weatherLocation.accuracy）の表示名
const ACCURACY_LABEL = {
  address: '住所から特定', venue: '会場名から特定', municipality: '市区町村まで',
  prefecture: '都道府県のみ', manual: '手動入力',
};

/** フォームの区切り見出し。項目が多いので「どこまでが何の設定か」を示す */
function SectionLabel({ children }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      margin: '18px 0 10px', fontSize: 11.5, fontWeight: 700,
      color: 'var(--brand-fg)', letterSpacing: 0.6,
    }}>
      <span style={{ flexShrink: 0 }}>{children}</span>
      <span style={{ flex: 1, height: 1, background: 'var(--sep)' }} />
    </div>
  );
}

// 種別ID配列 → 表示用ラベル配列（未指定は空）
function branchLabels(value) {
  return normalizeBranches(value).map(id => BRANCH_DEFS.find(b => b.id === id)?.label || id);
}

// 開始/終了の時刻入力 → カード表記の time 文字列「HH:MM～HH:MM」
function buildTime(f) {
  if (f.timeStart && f.timeEnd) return `${f.timeStart}～${f.timeEnd}`;
  return f.timeStart || '';
}

// 締切 date(YYYY-MM-DD) → カード表記「M月D日（曜）」文字列
function toDeadlineStr(d) {
  if (!d) return '';
  const t = new Date(d + 'T00:00:00Z');
  if (Number.isNaN(t.getTime())) return '';
  return `${t.getUTCMonth() + 1}月${t.getUTCDate()}日（${WD[t.getUTCDay()]}）`;
}
const miniOut = (c) => ({ fontSize: 11.5, fontWeight: 600, cursor: 'pointer', borderRadius: 7, padding: '5px 10px', color: c, background: 'transparent', border: `1px solid ${c}55` });
function fmtTime(iso) { try { return new Date(iso).toLocaleString('ja-JP', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }); } catch { return iso || ''; } }

// 入力欄・横スクロールする部品（並べ替え・表など）の上で始まった操作はタブ切り替えにしない
function startsInNoSwipeArea(target, root) {
  for (let el = target; el && el !== root; el = el.parentElement) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable || el.hasAttribute?.('data-no-swipe')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true;
    }
  }
  return false;
}

export default function AdminScreen({ theme, onBack, mode = 'login', onLoggedIn, onAuthChange, initialFilter = 'all', initialEditEvent = null, showTabs = false }) {
  const { primary } = theme;
  const [account, setAccount] = useState(() => { try { return JSON.parse(localStorage.getItem(ACCT_KEY)) || null; } catch { return null; } });
  // 保存済みアカウント情報があればセッション確認中ローディングを出す（ちらつき防止）
  const [checking, setChecking] = useState(() => { try { return !!JSON.parse(localStorage.getItem(ACCT_KEY)); } catch { return false; } });
  const [uInput, setUInput] = useState('');
  const [pInput, setPInput] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [form, setForm] = useState(EMPTY);
  // 新規登録時の FAQ・参加準備ガイド（イベントと一緒に送る。既存イベントは EventGuidePanel が個別に保存）
  const [guideValue, setGuideValue] = useState(EMPTY_GUIDE_VALUE);
  const [list, setList] = useState([]);
  const [history, setHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [reportUnread, setReportUnread] = useState(0);
  const [filter, setFilter] = useState(initialFilter); // all（追加修正＝公開系）| draft（下書き確認）
  const [editingId, setEditingId] = useState(null);
  const [editingDeadline, setEditingDeadline] = useState(null);
  // 編集中イベントの現在の座標（表示専用。手動入力は form.lat/lon が持つ）
  const [editingLocation, setEditingLocation] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [offices, setOffices] = useState([]);
  // 保存していない入力があるか（新しい版への自動の読み直しで内容を消さないため。swUpdate.js）
  const hasUnsaved = useMemo(() => {
    const { pref: _p, ...rest } = form;
    const { pref: _e, ...empty } = EMPTY;
    return !!editingId || !!uInput || !!pInput
      || JSON.stringify(rest) !== JSON.stringify(empty)
      || JSON.stringify(guideValue) !== JSON.stringify(EMPTY_GUIDE_VALUE);
  }, [form, editingId, uInput, pInput, guideValue]);
  useUnsavedInput(hasUnsaved);
  // 権限はサーバーが解決した account.permissions のみで判定（クライアント個人番号は使わない）
  const perms = useMemo(() => new Set(account?.permissions || []), [account]);
  const canCreate = perms.has('event:create');
  const canAddDelete = perms.has('event:delete');
  const canSeePresence = perms.has('account:read'); // 在席状況（所長・担当官のみ）
  const canSeeReports = perms.has('report:read'); // 利用者からの報告（所長・担当官のみ）
  // 閲覧数（担当範囲のイベントのみ。サーバー側でも同じ権限で判定する）
  const canSeeViews = perms.has('event:update') || perms.has('event:override') || perms.has('audit:read');
  const org = account?.organization ?? account?.pref ?? '*';
  // 画面幅の区分は公開ページと共通（useBreakpoint・表示の向き設定を含む）
  const isDesktop = useIsDesktop();
  const centered = isDesktop ? { maxWidth: CONTENT_MAX, width: '100%', margin: '0 auto', boxSizing: 'border-box' } : null;
  // 本文（スクロール領域）の実幅。管理画面の本体はログイン確認の後に現れるため、要素を state で受けて計測する
  const [scrollEl, setScrollEl] = useState(null);
  // スマホ: タブは1行の横スクロール＋本文の左右スワイプで切り替える（6タブが2段に折り返して窮屈だった）
  const tabBarRef = useRef(null);
  const swipeStart = useRef(null);
  useEffect(() => {
    // 選んだタブが横スクロールの外に隠れないよう、見える位置へ寄せる
    const el = tabBarRef.current?.querySelector('[aria-selected="true"]');
    try { el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }); } catch { /* noop */ }
  }, [filter]);
  const [scrollWidth, setScrollWidth] = useState(0);
  useEffect(() => {
    if (!scrollEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => { for (const e of entries) setScrollWidth(e.contentRect.width); });
    ro.observe(scrollEl);
    setScrollWidth(scrollEl.getBoundingClientRect().width);
    return () => ro.disconnect();
  }, [scrollEl]);

  useEffect(() => { fetchOfficesData().then(d => setOffices(Array.isArray(d) ? d : (d?.offices || []))).catch(() => {}); }, []);

  // 全 admin API はセッション Cookie で認証（credentials:'include'）。パスワードは送らない。
  const adminFetch = useCallback((path, init = {}) => fetch(path, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  }), []);
  const persistAccount = (acc) => { try { acc ? localStorage.setItem(ACCT_KEY, JSON.stringify(acc)) : localStorage.removeItem(ACCT_KEY); } catch { /* noop */ } };

  const loadList = useCallback(async () => {
    try {
      const r = await adminFetch('/api/admin/events');
      if (r.ok) { const j = await r.json(); setList(j.events || []); if (j.account) { setAccount(a => ({ ...(a || {}), ...j.account })); applyScope(j.account.organization); } }
    } catch { /* noop */ }
  }, [adminFetch]);

  // 管理画面を開いたとき、セッション Cookie の有効性をサーバーで確認（パスワードは送らない）
  useEffect(() => {
    if (!account) { setChecking(false); return; }
    (async () => {
      try {
        const r = await adminFetch('/api/admin/events');
        if (r.ok) { const j = await r.json(); setList(j.events || []); if (j.account) { setAccount(a => ({ ...(a || {}), ...j.account })); applyScope(j.account.organization); } }
        else { setAccount(null); persistAccount(null); onAuthChange?.(false); }
      } catch { /* noop */ }
      finally { setChecking(false); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 全国担当は、地本別の画面ならその地本を初期選択にする
  function applyScope(pref) { const p = pref && pref !== '*' ? pref : PAGE_PREF; if (p) setForm(f => ({ ...f, pref: p })); }
  // 地本別の画面であることはログイン後にだけ示す（ログイン画面はどの地本でも同じ）
  useEffect(() => {
    if (PAGE_PREF && account) document.title = `${PREFECTURE_INFO[PAGE_PREF].label}地本 運営画面`;
  }, [account]);

  // 詳細画面から渡された編集対象を、ログイン確認後に一度だけフォームへ読み込む
  const [editConsumed, setEditConsumed] = useState(false);
  const [fromDetail, setFromDetail] = useState(false); // 詳細起点の編集（戻る/保存で詳細へ戻す）
  useEffect(() => {
    if (account && initialEditEvent && !editConsumed) { startEdit(initialEditEvent); setEditConsumed(true); setFromDetail(true); }
  }, [account, initialEditEvent, editConsumed]);

  async function handleLogin() {
    setAuthErr(''); setBusy(true);
    try {
      // パスワードはこのリクエストでのみ送信し、保存しない。成功でセッション Cookie が発行される。
      // 先に鍵の作り方（scrypt の salt 等）を受け取り、ブラウザで鍵を作って送る（サーバーは軽い照合だけ。
      // Cloudflare の無料プランは1回の処理が10ミリ秒まで）。問い合わせに失敗したときはパスワードだけで試す。
      const user = uInput.trim();
      let proof = '';
      try {
        const k = await adminFetch('/api/admin/login', { method: 'POST', body: JSON.stringify({ step: 'kdf', user }) });
        const params = k.ok ? await k.json() : null;
        if (isUsableKdf(params)) proof = await deriveLoginProof(pInput, params);
      } catch { /* 鍵を作れなければパスワードだけで試す */ }
      const r = await adminFetch('/api/admin/login', { method: 'POST', body: JSON.stringify({ user, pass: pInput, ...(proof ? { proof } : {}) }) });
      if (r.ok) {
        const j = await r.json();
        const acc = j.account || { organization: j.pref, label: j.label };
        setAccount(acc); persistAccount(acc);
        onAuthChange?.(true);
        setUInput(''); setPInput('');
        if (mode === 'login' && onLoggedIn) { onLoggedIn(); return; } // 通常サイトへ
        applyScope(acc.organization); loadList();
      } else {
        // サーバーのメッセージ（ロック・残り回数）をそのまま表示。無ければ既定文言。
        let msg = '';
        try { msg = (await r.json())?.message || ''; } catch { /* noop */ }
        if (r.status === 429) setAuthErr(msg || 'ログインに続けて失敗したため、しばらくロックされています。時間をおいてお試しください。');
        else setAuthErr(msg || 'ユーザー名またはパスワードが違います。');
      }
    } catch { setAuthErr('通信に失敗しました。'); }
    finally { setBusy(false); }
  }
  async function logout() {
    try { await adminFetch('/api/admin/logout', { method: 'POST' }); } catch { /* noop */ }
    setAccount(null); setList([]); persistAccount(null); onAuthChange?.(false);
  }

  // 既存イベントの編集を開始（フォームへ読み込み）。※編集はユーザー通知を飛ばさない
  function startEdit(ev) {
    const tm = (ev.time || '').match(/(\d{1,2}:\d{2})\s*[～~-]\s*(\d{1,2}:\d{2})/);
    setForm({
      pref: ev.pref, multiDay: !!ev.endDate, date: ev.date || '', endDate: ev.endDate || '',
      title: ev.title || '', place: ev.place || '', address: ev.address || '',
      timeStart: tm ? tm[1] : '', timeEnd: tm ? tm[2] : '',
      category: ev.category || '広報活動', tag: ev.tag || '', ageRequirement: ev.ageRequirement || '',
      deadline: '', url: ev.url || '', notes: ev.notes || '', branch: normalizeBranches(ev.branch),
      tags: normalizeTags(ev.tags),
      // 手動入力の座標のみ復元する（自動取得ぶんは空欄にし、下の「現在の座標」で示す）
      lat: ev.weatherLocation?.accuracy === 'manual' ? String(ev.weatherLocation.latitude ?? '') : '',
      lon: ev.weatherLocation?.accuracy === 'manual' ? String(ev.weatherLocation.longitude ?? '') : '',
    });
    setEditingId(ev.id); setEditingDeadline(ev.deadline || null); setPreview(false); setMsg(null);
    setEditingLocation(ev.weatherLocation && ev.weatherLocation.latitude != null ? ev.weatherLocation : null);
    try { document.querySelector('[data-admin-scroll]')?.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* noop */ }
  }
  function cancelEdit() { setEditingId(null); setEditingDeadline(null); setEditingLocation(null); setForm(f => ({ ...EMPTY, pref: f.pref })); setMsg(null); }

  // 既存イベント（スクレイプ等）の上書きを取り消して元に戻す
  async function revertOverride() {
    if (!editingId || String(editingId).startsWith('manual-')) return;
    if (!window.confirm('このイベントの上書き修正を取り消して元の内容に戻しますか？')) return;
    setBusy(true);
    try {
      const r = await adminFetch('/api/admin/overrides', { method: 'DELETE', body: JSON.stringify({ id: editingId }) });
      if (r.ok) { if (fromDetail) { onBack?.(); return; } setMsg({ type: 'ok', text: '上書きを取り消しました。' }); cancelEdit(); }
      else setMsg({ type: 'err', text: '取り消しに失敗しました。' });
    } catch { setMsg({ type: 'err', text: '通信に失敗しました。' }); }
    finally { setBusy(false); }
  }

  async function submit(status) {
    setMsg(null);
    if (!form.title.trim() || !form.date) { setMsg({ type: 'err', text: 'タイトルと開催日は必須です。' }); return; }
    setBusy(true);
    try {
      if (editingId) {
        // 編集（通知なし）。締切は再入力時のみ更新
        const patch = {
          title: form.title, place: form.place, address: form.address, time: buildTime(form),
          category: form.category, tag: form.tag, ageRequirement: form.ageRequirement,
          branch: normalizeBranches(form.branch),
          tags: normalizeTags(form.tags),
          url: form.url, notes: form.notes, date: form.date, endDate: form.multiDay ? form.endDate : '',
        };
        // 座標は手動イベントのみ更新できる（スクレイプ品は自動取得に任せる）
        const coords = manualCoords(form);
        if (coords && String(editingId).startsWith('manual-')) patch.weatherLocation = coords;
        if (form.deadline) patch.deadline = toDeadlineStr(form.deadline);
        // 手動追加イベント(manual-…)は本体をPATCH。それ以外（スクレイプ等）はID単位の上書き保存。
        const isManual = String(editingId).startsWith('manual-');
        const r = isManual
          ? await adminFetch('/api/admin/events', { method: 'PATCH', body: JSON.stringify({ id: editingId, patch }) })
          : await adminFetch('/api/admin/overrides', { method: 'POST', body: JSON.stringify({ id: editingId, patch }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          if (fromDetail) { onBack?.(); return; } // 詳細起点の編集 → 詳細へ戻す
          setMsg({ type: 'ok', text: '更新しました（利用者への通知は送りません）。' }); cancelEdit(); loadList();
        } else setMsg({ type: 'err', text: j.error || '更新に失敗しました。' });
      } else {
        const payload = {
          ...form,
          endDate: form.multiDay ? form.endDate : '',
          time: buildTime(form),
          deadline: toDeadlineStr(form.deadline),
          tags: normalizeTags(form.tags),
          // 緯度経度が両方入っていれば手動座標として送る（片方だけなら送らない）
          ...(manualCoords(form) ? { weatherLocation: manualCoords(form) } : {}),
        };
        delete payload.multiDay; delete payload.timeStart; delete payload.timeEnd;
        delete payload.lat; delete payload.lon;
        const r = await adminFetch('/api/admin/events', { method: 'POST', body: JSON.stringify({ event: { ...payload, status, faq: guideValue.faq, guide: guideValue.guide, access: guideValue.access } }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          setMsg({ type: 'ok', text: status === 'published' ? '公開しました（全利用者に表示）。' : '下書き保存しました。' });
          setForm(f => ({ ...EMPTY, pref: f.pref, category: f.category })); setGuideValue(EMPTY_GUIDE_VALUE); setPreview(false); loadList();
        } else setMsg({ type: 'err', text: j.error || '保存に失敗しました。' });
      }
    } catch { setMsg({ type: 'err', text: '通信に失敗しました。' }); }
    finally { setBusy(false); }
  }
  async function setStatus(id, status) { setBusy(true); try { const r = await adminFetch('/api/admin/events', { method: 'PATCH', body: JSON.stringify({ id, patch: { status } }) }); if (r.ok) loadList(); } finally { setBusy(false); } }
  async function remove(id) { if (!window.confirm('このイベントを削除しますか？')) return; setBusy(true); try { const r = await adminFetch('/api/admin/events', { method: 'DELETE', body: JSON.stringify({ id }) }); if (r.ok) loadList(); } finally { setBusy(false); } }
  async function loadHistory() { try { const r = await adminFetch('/api/admin/history'); if (r.ok) { const j = await r.json(); setHistory(j.history || []); } } catch { /* noop */ } }
  // 利用者からの報告の未読件数（「報告」タブのバッジ＝運営サイト内の通知）。report:read 保持者のみ。
  const loadReportUnread = useCallback(async () => {
    try { const r = await adminFetch('/api/report?limit=200'); if (r.ok) { const j = await r.json(); setReportUnread(j.unread || 0); } } catch { /* noop */ }
  }, [adminFetch]);
  // ログイン後・タブ切替時に未読数を取得（新着報告の「運営サイト内通知」）。
  useEffect(() => { if (perms.has('report:read')) loadReportUnread(); }, [perms, filter, loadReportUnread]);
  function toggleHistory() { const n = !showHistory; setShowHistory(n); if (n) loadHistory(); }
  // 監査履歴は追記専用（削除不可）。削除UI・関数は廃止。

  function download(name, text, mime) { const b = new Blob([text], { type: mime }); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
  function exportJSON() { download(`jsdf-events-${Date.now()}.json`, JSON.stringify(list, null, 2), 'application/json'); }
  function exportCSV() {
    const cols = ['id', 'pref', 'date', 'endDate', 'title', 'place', 'address', 'time', 'category', 'branch', 'tag', 'tags', 'ageRequirement', 'deadline', 'url', 'notes', 'status'];
    const esc = v => { let s = v == null ? '' : String(v); if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"'; return s; };
    // 配列の項目は CSV では「・」区切りに直す（branch は内部ID→日本語ラベル）
    const cell = (e, c) => {
      if (c === 'branch') return branchLabels(e.branch).join('・');
      if (c === 'tags')   return normalizeTags(e.tags).join('・');
      return e[c];
    };
    const rows = [cols.join(',')].concat(list.map(e => cols.map(c => esc(cell(e, c))).join(',')));
    download(`jsdf-events-${Date.now()}.csv`, '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  }

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  // 種別は合同開催があるため複数選択（もう一度押すと解除）
  const toggleBranch = id => setForm(f => {
    const cur = normalizeBranches(f.branch);
    return { ...f, branch: cur.includes(id) ? cur.filter(b => b !== id) : [...cur, id] };
  });
  const isScoped = account && org !== '*';
  const prefOffices = useMemo(() => offices.filter(o => o.pref === form.pref), [offices, form.pref]);
  const facilities = useMemo(() => facilitiesForPref(form.pref), [form.pref]);

  // 座標は「両方入っていて日本の範囲の数値」のときだけ保存する。片方だけ・範囲外は警告を出す
  const coordsFilled  = Boolean(String(form.lat || '').trim() || String(form.lon || '').trim());
  const coordsInvalid = coordsFilled && !manualCoords(form);
  // 新規追加は手動イベント。編集時は manual-… だけが本体更新（それ以外は上書き修正）
  const isManualEvent = !editingId || String(editingId).startsWith('manual-');

  const input ={ width: '100%', boxSizing: 'border-box', fontFamily: F.sans, fontSize: 14, color: 'var(--text)', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '11px 13px', outline: 'none', marginBottom: 12 };
  const label = { fontSize: 12, fontWeight: 700, color: 'var(--text-sub)', marginBottom: 6, letterSpacing: 0.3 };
  // 入力欄の下に添える補助説明（何に使われる項目か・未入力だとどうなるかを書く）
  const hint  = { fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.7, margin: '-6px 0 14px' };

  // ── 自動ログイン確認中: ログイン画面のちらつきを防ぐローディング ──
  if (!account && checking) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg)', fontFamily: F.sans }}>
        <ScreenHeader primary={primary} title="運営者" subtitle="ADMIN" onBack={onBack} />
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>読み込み中…</div>
      </div>
    );
  }

  // ── ログイン画面 ──
  if (!account) {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg)', fontFamily: F.sans }}>
        <ScreenHeader primary={primary} title="運営者ログイン" subtitle="ADMIN" onBack={onBack} />
        <div style={{ flex: 1, overflowY: 'auto', padding: isDesktop ? '48px 18px' : '24px 18px' }}>
          <div style={{ maxWidth: 420, margin: '0 auto' }}>
          <div style={label}>ユーザー名</div>
          <input value={uInput} autoFocus onChange={e => setUInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }} placeholder="例: tokyo" style={input} />
          <div style={label}>パスワード</div>
          <input type="password" value={pInput} onChange={e => setPInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleLogin(); }} placeholder="パスワード" style={input} />
          {authErr && <div style={{ color: '#ef4444', fontSize: 12.5, marginBottom: 12 }}>{authErr}</div>}
          <button onClick={handleLogin} disabled={busy || !uInput || !pInput} style={{ width: '100%', padding: 13, borderRadius: 12, border: 'none', fontFamily: F.sans, fontSize: 15, fontWeight: 700, color: '#fff', background: (busy || !uInput || !pInput) ? 'var(--border)' : primary, cursor: (busy || !uInput || !pInput) ? 'default' : 'pointer' }}>{busy ? '確認中…' : 'ログイン'}</button>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 14, lineHeight: 1.7 }}>ログイン後は通常の画面に戻ります。管理メニューは「設定」内に表示されます。</div>
          </div>
        </div>
      </div>
    );
  }

  // ── 管理画面 ──
  const prefLabel = isScoped ? (PREFECTURE_INFO[org]?.label || org) : '全国';
  // 追加修正ページ＝公開系（下書き以外）、下書き確認ページ＝下書きのみ。重複を避けて分離。
  const shown = filter === 'draft' ? list.filter(e => e.status === 'draft') : list.filter(e => e.status !== 'draft');
  const isPastView = filter === 'past';
  const isPresenceView = filter === 'presence';
  const isReportsView = filter === 'reports';
  const isViewsView = filter === 'views';
  // タブ定義（在席状況・報告は権限を持つロールのみ）
  const TABS = [['all', '公開中'], ['draft', '下書き'], ['past', '終了済み']];
  if (canSeeViews) TABS.push(['views', '閲覧数']);
  if (canSeeReports) TABS.push(['reports', '報告']);
  if (canSeePresence) TABS.push(['presence', '在席状況']);
  // スマホ（1列表示）のときだけ、タブを横スクロール＋本文スワイプで切り替える
  const swipeTabs = showTabs && !editingId && !isDesktop;
  function onSwipeStart(e) {
    swipeStart.current = null;
    if (!swipeTabs || e.touches.length !== 1 || startsInNoSwipeArea(e.target, e.currentTarget)) return;
    const t = e.touches[0];
    swipeStart.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  }
  function onSwipeEnd(e) {
    const s = swipeStart.current;
    swipeStart.current = null;
    if (!s || !e.changedTouches?.length) return;
    const t = e.changedTouches[0];
    const next = neighborTab(TABS.map(([v]) => v), filter, swipeDirection({ dx: t.clientX - s.x, dy: t.clientY - s.y, dt: Date.now() - s.t }));
    if (!next) return;
    setFilter(next);
    try { scrollEl?.scrollTo({ top: 0 }); } catch { /* noop */ }
  }
  // 下書き確認ページでは登録フォームを出さない（編集時のみ表示）。追加修正ページは常時表示。
  const showForm = (filter === 'all') || !!editingId; // 'draft'・'past' ではフォームを出さない（編集時を除く）
  // 2列にするのは「フォーム」と「一覧」を同時に出す画面だけ（過去・在席・報告の各パネルは1列で広く使う）
  const twoCol = isDesktop && scrollWidth >= TWO_COL_MIN && showForm && !isPastView && !isPresenceView && !isReportsView && !isViewsView;
  // 本文の枠: 2列・各パネルは CONTENT_MAX まで。フォームを1列で出すときは設定画面と同じ 720px に抑える
  const contentBox = !isDesktop ? undefined
    : { ...centered, maxWidth: (showForm && !twoCol) ? 720 : CONTENT_MAX };
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--bg)', fontFamily: F.sans }}>
      <ScreenHeader primary={primary} title={editingId ? '編集' : (filter === 'draft' ? '下書き確認' : filter === 'past' ? '過去イベント' : filter === 'presence' ? '在席状況' : filter === 'reports' ? '利用者からの報告' : filter === 'views' ? '閲覧数' : 'イベント追加・修正')} subtitle="ADMIN"
        onBack={(editingId && !fromDetail) ? cancelEdit : onBack}
        trailing={<button onClick={logout} style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.25)', color: '#fff', borderRadius: 8, fontSize: 12, padding: '6px 10px', cursor: 'pointer' }}>ログアウト</button>} />
      {/* タブ（追加・修正／下書き／過去／在席状況）。1ページで全機能にアクセス */}
      {showTabs && !editingId && (
        <div ref={tabBarRef} role="tablist" aria-label="運営メニュー" data-no-swipe
          style={{ display: 'flex', gap: 8, padding: '10px 16px 0', flexShrink: 0,
            ...(swipeTabs
              ? { flexWrap: 'nowrap', overflowX: 'auto', scrollSnapType: 'x proximity', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', paddingBottom: 2 }
              : { flexWrap: 'wrap' }),
            ...(contentBox ? { ...contentBox, maxWidth: contentBox.maxWidth + 32 } : {}) }}>
          {TABS.map(([v, jp]) => {
            const on = filter === v;
            return (
              <button key={v} role="tab" aria-selected={on} onClick={() => setFilter(v)} style={{
                ...(swipeTabs ? { flex: '0 0 auto', padding: '9px 16px', scrollSnapAlign: 'center', whiteSpace: 'nowrap' } : { flex: 1, padding: '9px 0' }),
                borderRadius: 9, fontFamily: F.sans, fontSize: 13, fontWeight: 700,
                cursor: 'pointer', border: `1px solid ${on ? primary : 'var(--border)'}`,
                background: on ? primary : 'var(--card)', color: on ? '#fff' : 'var(--text-sub)',
              }}>{jp}{v === 'draft' && list.filter(e => e.status === 'draft').length > 0 ? `（${list.filter(e => e.status === 'draft').length}）` : ''}{v === 'reports' && reportUnread > 0 ? `（${reportUnread}）` : ''}</button>
            );
          })}
        </div>
      )}
      {swipeTabs && (
        <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5, padding: '6px 16px 0', flexShrink: 0 }}>
          {TABS.map(([v]) => <span key={v} style={{ width: filter === v ? 14 : 5, height: 5, borderRadius: 3, background: filter === v ? primary : 'var(--border)', transition: 'width .2s' }} />)}
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', marginLeft: 6 }}>左右にスワイプで切り替え</span>
        </div>
      )}
      {/* overflowX:hidden = 横方向のドラッグ/遊びを抑止（overflowY:auto のみだと
          CSS仕様で overflow-x が auto になり、はみ出し時に横スクロールが生じる）。
          フォーム内の要素は各自 width:100%/minWidth:0 で縮むため内容は欠けない。 */}
      <div data-admin-scroll ref={setScrollEl} onTouchStart={onSwipeStart} onTouchEnd={onSwipeEnd} onTouchCancel={() => { swipeStart.current = null; }} style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '16px 16px', paddingBottom: 'calc(env(safe-area-inset-bottom,0px) + 28px)' }}>
        <div style={contentBox}>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>ログイン中: <strong style={{ color: 'var(--text)' }}>{account.label}</strong>（担当: {prefLabel}）</div>
        {['match', 'national'].includes(adminPageRelation(PAGE_PREF, org)) && (
          <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: `${primary}10`, border: `1px solid ${primary}33`, fontSize: 12.5, lineHeight: 1.7, color: 'var(--text)' }}>
            この画面は<strong>{PREFECTURE_INFO[PAGE_PREF].label}地本</strong>の運営画面です。操作できる範囲はアカウントの担当範囲で決まります。
          </div>
        )}
        {adminPageRelation(PAGE_PREF, org) === 'mismatch' && (
          <div role="alert" style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: '#f59e0b14', border: '1px solid #f59e0b55', fontSize: 12.5, lineHeight: 1.7, color: 'var(--text)' }}>
            この画面は{PREFECTURE_INFO[PAGE_PREF].label}地本用ですが、ログイン中のアカウントの担当は{prefLabel}地本です（操作できるのは{prefLabel}地本のイベントだけです）。
            {PREFECTURE_INFO[org] && <> <a href={adminPathFor(org)} style={{ color: 'var(--brand-fg)', fontWeight: 700 }}>{prefLabel}地本の運営画面へ移動</a></>}
          </div>
        )}

        {/* 権限はサーバー側のロールで決定（操作者ID＝displayId・氏名は表示しない） */}
        <div style={{ marginBottom: 14, padding: '10px 12px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--text)' }}>
            操作者: <strong>{account.displayId || account.label}</strong>
            {account.role && <span style={{ marginLeft: 6, color: 'var(--text-muted)' }}>役割: {account.role}</span>}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
            権限: {canCreate ? '追加' : ''}{canAddDelete ? '・削除' : ''}{canCreate ? '・編集' : '編集'}{perms.has('event:publish') ? '・公開' : '（公開不可）'}
          </div>
        </div>

        {/* デスクトップ: 入力フォーム（左）＋一覧・各パネル（右）の2列。それ以外は従来どおり縦に1列 */}
        <div style={twoCol ? { display: 'grid', gridTemplateColumns: `minmax(0, ${FORM_COL}px) minmax(0, 1fr)`, gap: 24, alignItems: 'start' } : undefined}>
        <div style={twoCol ? { minWidth: 0 } : undefined}>
        {showForm && (<>
        <div style={{ fontSize: 13, fontWeight: 700, color: editingId ? 'var(--brand-fg)' : 'var(--text)', marginBottom: 12 }}>
          {editingId ? '既存イベントを編集中' : 'イベントを登録'}
        </div>

        <SectionLabel>基本</SectionLabel>

        <div style={label}>地本</div>
        {isScoped ? <div style={{ ...input, background: 'var(--bg)', color: 'var(--text-muted)' }}>{prefLabel}（ログイン地本）</div>
          : <select value={form.pref} onChange={e => set('pref', e.target.value)} style={input}>{PREF_ENTRIES.map(([id, info]) => <option key={id} value={id}>{info.label}</option>)}</select>}

        <div style={label}>イベント名 *</div>
        <input value={form.title} onChange={e => set('title', e.target.value)} placeholder="例: 〇〇駐屯地 創立記念行事" style={input} />
        <div style={hint}>一覧・詳細の見出しになります。会場名や案内文は入れず、イベントの名称だけを入力してください。</div>

        <SectionLabel>開催日時</SectionLabel>

        {/* 日程: 1日 / 連日 */}
        <div style={label}>日程</div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {[['single', '1日のみ'], ['multi', '連日']].map(([v, jp]) => {
            const on = (v === 'multi') === form.multiDay;
            return <button key={v} onClick={() => set('multiDay', v === 'multi')} style={{ flex: 1, padding: '9px 0', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', border: `1px solid ${on ? primary : 'var(--border)'}`, background: on ? `${primary}18` : 'var(--card)', color: on ? 'var(--brand-fg)' : 'var(--text-sub)' }}>{jp}</button>;
          })}
        </div>

        {/* 連日は日付入力が幅を取るため縦に並べる（右マージン消失を防ぐ） */}
        <div style={label}>{form.multiDay ? '開始日 *' : '開催日 *'}</div>
        <input type="date" value={form.date} onChange={e => set('date', e.target.value)} style={input} />
        {form.multiDay && <>
          <div style={label}>終了日</div>
          <input type="date" value={form.endDate} onChange={e => set('endDate', e.target.value)} style={input} />
        </>}

        <div style={label}>時間</div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6 }}>
          <input type="time" value={form.timeStart} onChange={e => set('timeStart', e.target.value)} style={{ ...input, marginBottom: 0, flex: 1, minWidth: 0 }} />
          <span style={{ color: 'var(--text-muted)', fontSize: 14 }}>〜</span>
          <input type="time" value={form.timeEnd} onChange={e => set('timeEnd', e.target.value)} style={{ ...input, marginBottom: 0, flex: 1, minWidth: 0 }} />
        </div>
        <div style={hint}>分からない場合は空のままにしてください（カードには「時間未定」と出ます）。推測で入れないでください。</div>

        <div style={label}>申込締切</div>
        <input type="date" value={form.deadline} onChange={e => set('deadline', e.target.value)} style={input} />
        <div style={hint}>締切7日前からカードに残り日数が出ます。お気に入り登録者には通知のリマインダーも届きます。</div>

        <SectionLabel>分類（公開サイトの絞り込みに使われます）</SectionLabel>

        <div style={{ display: 'flex', gap: 10 }}>
          {/* minWidth:0 で選択肢の長い select が縮む（無いと横はみ出しの原因になる） */}
          <div style={{ flex: 1, minWidth: 0 }}><div style={label}>イベント種別</div><select value={form.category} onChange={e => set('category', e.target.value)} style={input}>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
          <div style={{ flex: 1, minWidth: 0 }}><div style={label}>申込要否</div><select value={form.tag} onChange={e => set('tag', e.target.value)} style={input}>{APPLY_OPTS.map(o => {
            // 同時に選べないタグ（例: タグで「入場無料」を選んでいると「要予約」は選べない）
            const blocked = o && o !== form.tag && conflictingTags(o).some(t => normalizeTags(form.tags).includes(t));
            return <option key={o} value={o} disabled={blocked}>{o || '—'}{blocked ? '（タグと同時に選べません）' : ''}</option>;
          })}</select></div>
        </div>
        <div style={hint}>
          イベント種別はカードのバッジと「種別」の絞り込みに使われます（9種から1つ）。
          申込要否はカードに併記されます（1つ）。
        </div>

        {/* 属性タグ（複数選択）。公開サイトの絞り込みチップと同じ8種 */}
        <div style={label}>タグ（複数選択可）</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
          {TAG_DEFS.map(({ id, label: tl }) => {
            const isOn = normalizeTags(form.tags).includes(id);
            // 同時に選べない組（入場無料⇔要予約・家族向け⇔学生向け）。申込要否の選択も含めて判定する
            const blockedBy = isOn ? null : conflictingTags(id).find(t => normalizeTags(form.tags).includes(t) || form.tag === t);
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isOn}
                disabled={!!blockedBy}
                title={blockedBy ? `「${blockedBy}」と同時に選べません` : undefined}
                onClick={() => setForm(prev => {
                  const cur = normalizeTags(prev.tags);
                  return { ...prev, tags: cur.includes(id) ? cur.filter(t => t !== id) : [...cur, id] };
                })}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '7px 12px', borderRadius: 999, cursor: 'pointer',
                  border: `1.5px solid ${isOn ? primary : 'var(--border)'}`,
                  background: isOn ? `${primary}18` : 'var(--card)',
                  color: isOn ? 'var(--brand-fg)' : 'var(--text-sub)',
                  fontSize: 12.5, fontWeight: isOn ? 700 : 500, fontFamily: F.sans,
                  ...(blockedBy ? { opacity: 0.4, cursor: 'not-allowed', textDecoration: 'line-through' } : {}),
                }}
              >
                {isOn ? '✓ ' : ''}{tl}
              </button>
            );
          })}
        </div>
        <div style={hint}>
          公開サイトの絞り込みチップと同じ項目です。未選択でもイベント名・備考に該当する語があれば
          自動で絞り込みに出ますが、確実に出したいときはここで選んでください。
          「入場無料」と「要予約」、「家族向け」と「学生向け」は同時に選べません（申込要否の選択も含みます）。
        </div>

        {/* 自衛隊の種別（陸/海/空）。合同開催は複数選択可。未選択なら文面から自動推定 */}
        <div style={label}>自衛隊の種別（複数選択可）</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
          {BRANCH_DEFS.map(({ id, label: bl, short, color }) => {
            const isOn = normalizeBranches(form.branch).includes(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleBranch(id)}
                aria-pressed={isOn}
                style={{
                  cursor: 'pointer', fontFamily: F.sans, fontSize: 13,
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 14px', borderRadius: 20,
                  border: `1.5px solid ${isOn ? color : 'var(--border)'}`,
                  background: isOn ? color : 'var(--card)',
                  color: isOn ? '#fff' : 'var(--text-sub)',
                  fontWeight: isOn ? 700 : 400,
                }}
              >
                <span style={{
                  fontSize: 11, fontWeight: 700, lineHeight: '16px',
                  width: 16, height: 16, borderRadius: 4, textAlign: 'center',
                  background: isOn ? 'rgba(255,255,255,0.25)' : `${color}1f`,
                  color: isOn ? '#fff' : color,
                }}>
                  {short}
                </span>
                {bl}
              </button>
            );
          })}
        </div>
        <div style={hint}>
          未選択のままでも保存できます（イベント名・会場から自動で推定します）。
          推定が付かない場合は絞り込みの「陸上／海上／航空」に出ません。
        </div>

        <div style={label}>対象・年齢</div>
        <select value={AGE_OPTIONS.includes(form.ageRequirement) ? form.ageRequirement : ''} onChange={e => set('ageRequirement', e.target.value)} style={input}>{AGE_OPTIONS.map(o => <option key={o} value={o}>{o || '—（定型から選ぶ。自由入力は下欄）'}</option>)}</select>
        <input value={form.ageRequirement} onChange={e => set('ageRequirement', e.target.value)} placeholder="対象を自由入力（例: 中学生以上の男子）" style={input} />
        <div style={hint}>詳細画面の「対象」に出ます。定型から選ぶか、下欄に自由入力してください（絞り込みには使いません）。</div>

        <SectionLabel>会場</SectionLabel>

        {/* 会場: 駐屯地・基地・案内所から選択 */}
        <div style={label}>駐屯地・基地・案内所から選択</div>
        <select value="" onChange={e => {
          const [kind, idx] = e.target.value.split(':');
          if (kind === 'f') { const f = facilities[+idx]; if (f) setForm(p => ({ ...p, place: f.name, address: f.address || p.address })); }
          else if (kind === 'o') { const o = prefOffices[+idx]; if (o) setForm(p => ({ ...p, place: o.name, address: o.address || p.address, url: p.url || o.url || '' })); }
        }} style={input}>
          <option value="">— 選択して会場・住所を自動入力 —</option>
          {facilities.length > 0 && <optgroup label="駐屯地・基地">{facilities.map((f, i) => <option key={'f' + i} value={`f:${i}`}>{f.name}</option>)}</optgroup>}
          {prefOffices.length > 0 && <optgroup label="案内所・事務所">{prefOffices.map((o, i) => <option key={'o' + i} value={`o:${i}`}>{o.name}</option>)}</optgroup>}
        </select>

        <div style={label}>会場名（上の選択で自動入力／自由入力も可）</div>
        <input value={form.place} onChange={e => set('place', e.target.value)} placeholder="例: 陸上自衛隊〇〇駐屯地" style={input} />
        <div style={label}>住所</div>
        <input value={form.address} onChange={e => set('address', e.target.value)} placeholder="例: 東京都〇〇区…" style={input} />
        {(form.address || form.place) && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(form.address || form.place)}`} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', margin: '-4px 0 14px', fontSize: 12, fontWeight: 600, color: 'var(--brand-fg)', textDecoration: 'none' }}>地図で確認</a>}

        {/* 天気予報用の座標。通常は会場名・住所から自動取得されるので空のままでよい。
            会場名が特定できず「都道府県どまり」になると詳細画面に天気が出ないため、
            その場合だけ手動で入れられるようにする（サーバーは accuracy:'manual' で保存）。 */}
        <div style={label}>天気予報用の座標（任意）</div>
        {editingLocation && (
          <div style={{ ...hint, margin: '-2px 0 8px' }}>
            現在の座標: {editingLocation.label ? `${editingLocation.label} ` : ''}
            {Number(editingLocation.latitude).toFixed(3)}, {Number(editingLocation.longitude).toFixed(3)}
            （精度: {ACCURACY_LABEL[editingLocation.accuracy] || editingLocation.accuracy || '不明'}）
            {editingLocation.accuracy === 'prefecture' && ' — この精度では天気を表示しません。下に座標を入れると表示されます。'}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <input value={form.lat} onChange={e => set('lat', e.target.value)} placeholder="緯度（例: 35.681）" inputMode="decimal" style={input} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <input value={form.lon} onChange={e => set('lon', e.target.value)} placeholder="経度（例: 139.767）" inputMode="decimal" style={input} />
          </div>
        </div>
        <div style={hint}>
          空欄なら会場名・住所から自動で取得します（通常はこのままで構いません）。
          両方入れたときだけ手動の座標として保存します。
          {coordsInvalid && <span style={{ color: '#ef4444', fontWeight: 700 }}>　※ 日本の範囲外か数値でないため保存されません。</span>}
          {!isManualEvent && editingId && '　※ 自動収集イベントの座標は上書きできません（自動取得に任せます）。'}
        </div>

        <SectionLabel>詳細・リンク</SectionLabel>

        <div style={label}>公式URL</div>
        <input value={form.url} onChange={e => set('url', e.target.value)} placeholder="https://www.mod.go.jp/pco/..." inputMode="url" style={input} />
        <div style={hint}>詳細画面の「公式ページで確認」ボタンの遷移先です。未入力なら地本の公式サイトへ案内します。</div>

        <div style={label}>備考</div>
        <textarea value={form.notes} onChange={e => set('notes', e.target.value)} rows={2} placeholder="補足事項（持ち物・雨天時の扱いなど）" style={{ ...input, resize: 'vertical' }} />
        <div style={hint}>詳細画面に表示されます。ここに書いた語はタグの自動判定にも使われます（例:「抽選」「オンライン」）。</div>
        {editingId && editingDeadline && <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 12 }}>現在の締切: {editingDeadline}（締切欄を空のままなら保持されます）</div>}

        {/* 閲覧統計（既存イベントのみ） */}
        {editingId && canSeeViews && (
          <>
            <SectionLabel>閲覧統計</SectionLabel>
            <EventViewStats key={`views-${editingId}`} eventId={editingId} adminFetch={adminFetch} primary={primary} />
          </>
        )}

        {/* よくある質問・参加準備ガイド。新規はイベントと一緒に、既存は個別に保存する */}
        <SectionLabel>よくある質問・参加準備ガイド・交通アクセス</SectionLabel>
        {editingId
          ? <EventGuidePanel key={`guide-${editingId}`} eventId={editingId} adminFetch={adminFetch} primary={primary} styles={{ input, label, hint }} />
          : <EventGuideEditor value={guideValue} onChange={setGuideValue} styles={{ input, label, hint }} primary={primary} />}

        {/* 開催状況（中止・延期・受付終了）と変更のお知らせ。既存イベントの編集時のみ。
            内容の「変更を更新する」とは別に、その場で登録・公開される（変更履歴として残る） */}
        {editingId && (
          <>
            <SectionLabel>開催状況・変更のお知らせ</SectionLabel>
            <EventChangesPanel
              key={editingId}
              eventId={editingId}
              adminFetch={adminFetch}
              primary={primary}
              canPublish={perms.has('event:publish')}
              onChanged={loadList}
              styles={{ input, label, hint }}
            />
          </>
        )}

        {/* 画像（チラシ・会場写真）。公開画面は当面「（現在準備中）」のみで、登録した画像は運営画面でだけ見える */}
        <SectionLabel>画像</SectionLabel>
        {editingId
          ? <EventImagesPanel key={`images-${editingId}`} eventId={editingId} adminFetch={adminFetch} primary={primary} styles={{ input, label, hint }} />
          : <div style={hint}>画像はイベントを登録した後、編集画面から追加できます。</div>}

        {/* 編集記録（誰が追加・修正したか）。既存イベントの編集時のみ */}
        {editingId && <EditLogPanel key={`log-${editingId}`} eventId={editingId} adminFetch={adminFetch} styles={{ label }} />}

        <button onClick={() => setPreview(p => !p)} style={{ width: '100%', padding: 12, borderRadius: 10, marginBottom: 12, cursor: 'pointer', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 13, fontWeight: 600 }}>{preview ? 'プレビューを隠す' : 'プレビュー（カード表示イメージ）'}</button>
        {preview && <PreviewCard form={form} primary={primary} prefLabel={isScoped ? prefLabel : (PREFECTURE_INFO[form.pref]?.label || form.pref)} />}

        {msg && <div style={{ padding: '10px 13px', borderRadius: 10, margin: '4px 0 12px', fontSize: 12.5, lineHeight: 1.6, background: msg.type === 'ok' ? '#16a34a14' : '#ef444412', border: `1px solid ${msg.type === 'ok' ? '#16a34a44' : '#ef444433'}`, color: msg.type === 'ok' ? '#15803d' : '#ef4444' }}>{msg.text}</div>}

        {/* 保存ボタン（編集時は更新／キャンセル） */}
        {editingId ? (
          <div style={{ marginBottom: 26 }}>
            {!String(editingId).startsWith('manual-') && (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8, lineHeight: 1.6 }}>
                これは自動収集イベントの「上書き修正」です（元データは変えず、表示内容のみ上書きします）。
              </div>
            )}
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={cancelEdit} disabled={busy} style={{ flex: 1, padding: 15, borderRadius: 12, fontFamily: F.sans, fontSize: 15, fontWeight: 700, cursor: busy ? 'default' : 'pointer', background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--text-sub)' }}>キャンセル</button>
              <button onClick={() => submit()} disabled={busy} style={{ flex: 2, padding: 15, borderRadius: 12, border: 'none', fontFamily: F.sans, fontSize: 15, fontWeight: 700, color: '#fff', background: busy ? 'var(--border)' : primary, cursor: busy ? 'default' : 'pointer' }}>{busy ? '更新中…' : '変更を更新する'}</button>
            </div>
            {!String(editingId).startsWith('manual-') && (
              <button onClick={revertOverride} disabled={busy} style={{ marginTop: 10, width: '100%', padding: 12, borderRadius: 10, background: 'transparent', border: '1px solid #ef444455', color: '#ef4444', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>上書きを取り消して元に戻す</button>
            )}
          </div>
        ) : canAddDelete ? (
          <div style={{ display: 'flex', gap: 10, marginBottom: 26 }}>
            <button onClick={() => submit('draft')} disabled={busy} style={{ flex: 1, padding: 15, borderRadius: 12, fontFamily: F.sans, fontSize: 15, fontWeight: 700, cursor: busy ? 'default' : 'pointer', background: 'var(--card)', border: `1px solid ${primary}`, color: 'var(--brand-fg)' }}>下書き保存</button>
            <button onClick={() => submit('published')} disabled={busy} style={{ flex: 1, padding: 15, borderRadius: 12, border: 'none', fontFamily: F.sans, fontSize: 15, fontWeight: 700, color: '#fff', background: busy ? 'var(--border)' : primary, cursor: busy ? 'default' : 'pointer' }}>公開する</button>
          </div>
        ) : (
          <div style={{ marginBottom: 26, padding: '12px 14px', borderRadius: 10, background: 'var(--card)', border: '1px dashed var(--border)', fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.7 }}>
            この個人番号ではイベントの新規追加はできません（追加・削除は <strong>001（所長）</strong> のみ）。既存イベントの「編集」は可能です。
          </div>
        )}
        </>)}

        </div>
        <div style={twoCol ? { minWidth: 0 } : undefined}>
        {/* 過去イベント（閲覧専用。「現在・今後」「監査履歴」とは別画面） */}
        {isPastView && <PastEventsPanel adminFetch={adminFetch} account={account} primary={primary} />}

        {/* 在席状況（誰がログイン中か。account:read を持つロールのみ・別画面） */}
        {isPresenceView && <PresencePanel adminFetch={adminFetch} primary={primary} />}

        {/* 利用者からの報告（report:read を持つロールのみ・別画面） */}
        {/* イベント別の閲覧数（担当範囲のみ・閲覧専用） */}
        {isViewsView && <ViewStatsPanel adminFetch={adminFetch} primary={primary} scopeLabel={prefLabel} />}

        {isReportsView && <ReportsPanel adminFetch={adminFetch} primary={primary} account={account} onUnreadChange={loadReportUnread} canManage={perms.has('report:manage')} />}

        {/* 一覧 + 出力 + 履歴（現在・今後／下書き） */}
        {!isPastView && !isPresenceView && !isReportsView && !isViewsView && (<>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', flex: 1 }}>{filter === 'draft' ? '下書き一覧' : '公開中のイベント'}（{shown.length}）</div>
          <button onClick={exportCSV} disabled={!list.length} style={miniOut(primary)}>CSV</button>
          <button onClick={exportJSON} disabled={!list.length} style={miniOut(primary)}>JSON</button>
          <button onClick={toggleHistory} style={miniOut(primary)}>{showHistory ? '履歴を閉じる' : '変更履歴'}</button>
        </div>

        {showHistory && (
          <div style={{ marginBottom: 16, padding: '10px 12px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text)', flex: 1 }}>監査履歴（新しい順・追記専用）</div>
            </div>
            {history.length === 0 ? <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>履歴はありません。</div>
              : history.map((h, i) => (
                <div key={h.at + i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.7, borderTop: i ? '1px solid var(--sep)' : 'none', padding: '6px 0' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontFamily: F.mono }}>{fmtTime(h.at)}</span> <strong style={{ color: 'var(--text)' }}>{h.actorId || h.user}</strong> {ACTION_LABEL[h.action] || h.action}{h.result && h.result !== 'success' ? `[${h.result}]` : ''}{h.note ? `（${h.note}）` : ''}: 「{h.title || '—'}」
                  </div>
                </div>
              ))}
          </div>
        )}

        {shown.length === 0 ? <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>まだありません。</div>
          : shown.map(ev => (
            <div key={ev.id} style={{ padding: '10px 12px', marginBottom: 8, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: '#fff', background: STATUS_COLOR[ev.status] || '#888', borderRadius: 5, padding: '2px 6px' }}>{STATUS_LABEL[ev.status] || ev.status || '—'}</span>
                <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</div>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: '4px 0 2px' }}>{(PREFECTURE_INFO[ev.pref]?.label || ev.pref)}・{ev.date}{ev.endDate ? `〜${ev.endDate}` : ''}{ev.place ? `・${ev.place}` : ''}</div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)', opacity: 0.8, margin: '0 0 10px' }}>担当: 作成 {ev.createdBy || '—'}{ev.updatedBy && ev.updatedBy !== ev.createdBy ? ` / 最終編集 ${ev.updatedBy}` : ''}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Mini onClick={() => startEdit(ev)} color={primary}>編集</Mini>
                {ev.status !== 'published' && <Mini onClick={() => setStatus(ev.id, 'published')} color="#16a34a">公開</Mini>}
                {ev.status === 'published' && <Mini onClick={() => setStatus(ev.id, 'draft')} color="#888">下書きへ</Mini>}
                {ev.status !== 'closed' && <Mini onClick={() => setStatus(ev.id, 'closed')} color="#b45309">受付終了</Mini>}
                {ev.status !== 'cancelled' && <Mini onClick={() => setStatus(ev.id, 'cancelled')} color="#ef4444">中止</Mini>}
                {canAddDelete && <Mini onClick={() => remove(ev.id)} color="#ef4444" outline>削除</Mini>}
              </div>
            </div>
          ))}
        </>)}
        </div>
        </div>
        </div>
      </div>
    </div>
  );
}

function Mini({ onClick, color, outline, children }) {
  return <button onClick={onClick} style={{ fontSize: 13, fontWeight: 700, cursor: 'pointer', borderRadius: 9, padding: '9px 16px', minHeight: 38, color: outline ? color : '#fff', background: outline ? 'transparent' : color, border: `1px solid ${color}${outline ? '88' : ''}` }}>{children}</button>;
}

function PreviewCard({ form, primary, prefLabel }) {
  return (
    <div style={{ marginBottom: 14, padding: 14, borderRadius: 12, background: 'var(--card)', border: `1px dashed ${primary}66` }}>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 6 }}>プレビュー（公開時のカード表示イメージ）</div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--brand-fg)', background: `${primary}18`, borderRadius: 5, padding: '2px 7px' }}>{prefLabel}</span>
        {form.category && <span style={{ fontSize: 11, color: 'var(--text-sub)' }}>{form.category}</span>}
        {form.tag && <span style={{ fontSize: 11, color: 'var(--text-sub)' }}>· {form.tag}</span>}
        {branchLabels(form.branch).length > 0 && (
          <span style={{ fontSize: 11, color: 'var(--text-sub)' }}>· {branchLabels(form.branch).join('・')}</span>
        )}
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)', lineHeight: 1.4 }}>{form.title || '（イベント名）'}</div>
      <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.7 }}>
        日時: {form.date || '----/--/--'}{form.multiDay && form.endDate ? `〜${form.endDate}` : ''}{buildTime(form) ? `　${buildTime(form)}` : ''}<br />
        {form.place && <>場所: {form.place}<br /></>}
        {form.ageRequirement && <>対象: {form.ageRequirement}<br /></>}
        {form.deadline && <>締切: {toDeadlineStr(form.deadline)}</>}
      </div>
    </div>
  );
}
