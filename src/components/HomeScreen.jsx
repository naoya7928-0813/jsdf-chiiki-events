import { useState, useMemo, Suspense } from 'react';
import { ICO } from './Icons';
import { BottomTabBar, F, Spinner, ErrorBanner, splitDate, StatusBadge } from './Shared';
import JapanMap from './JapanMap';
import { useIsDesktop } from '../hooks/useBreakpoint';
import { lazyWithRecovery } from '../utils/lazyChunk';
// 開いたときだけ読む（初回表示の JS を減らす。2026-11-23 の実測で一覧の描画が遅かったため）
const NearbyOfficesModal = lazyWithRecovery(() => import('./NearbyOfficesModal'));
const SizeCompareModal = lazyWithRecovery(() => import('./SizeCompareModal'));
import { CORRIDOR_TRIAL_URL } from '../config';
import { REGION_BY_ID, SUPPORTED_PREFECTURES, PREFECTURE_INFO, countEventsByRegion, getSupportedPrefsByRegion } from '../data/regionMap';
import { weekendRange, isWeekendEvent } from '../../shared/eventPage.cjs';
import { jstTodayStr } from '../utils/date';
import { isFinishedToday } from '../../shared/eventStatus.cjs';


// ─── 地図ホーム画面 ───────────────────────────────────────────
// ヘッダー右上のボタン。アイコンだけでは何のボタンか分からないため、何をするかが分かる文字を添える
// （「大きさ」「近く」では伝わらないとの指摘で「広さ比較」「周辺検索」に。2026-12-06）
// 「周辺検索」は実際には窓口（地本・募集案内所）を探す機能なので「窓口検索」に改め、近くのイベントへの導線を付けた（同日）
// アイコンと文字が近すぎて読みにくいとの指摘で、間を 2px → 5px に広げ、ボタンを少し高くした（2026-12-06）
const headerBtn = {
  width: 'clamp(46px, 13vw, 52px)', height: 'clamp(48px, 13.5vw, 54px)', borderRadius: 10,
  background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.22)',
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 5,
  cursor: 'pointer', padding: 0, color: '#fff',
};
const headerBtnLabel = { fontSize: 9.5, lineHeight: 1, fontWeight: 600, letterSpacing: 0, whiteSpace: 'nowrap' };

export default function HomeScreen({
  events, loading, error, theme,
  favorites, unreadCount,
  onOpenNotifications, onOpenRegion, onOpenList, onOpenSettings, onOpenFavorites, onOpenDetail,
  initialRegionId,
}) {
  const { primary } = theme;
  const isDesktop = useIsDesktop();

  // 近くの施設モーダル
  const [nearbyOpen, setNearbyOpenRaw] = useState(false);
  const [nearbyLoaded, setNearbyLoaded] = useState(false);
  const setNearbyOpen = (v) => { if (v) setNearbyLoaded(true); setNearbyOpenRaw(v); };
  // 大きさくらべ（基地・駐屯地の広さ・滑走路の長さ）
  const [sizeOpen, setSizeOpenRaw] = useState(false);
  const [sizeLoaded, setSizeLoaded] = useState(false);
  const setSizeOpen = (v) => { if (v) setSizeLoaded(true); setSizeOpenRaw(v); };

  // 地図上で選択中の地域ID
  const [selectedRegionId, setSelectedRegionId] = useState(initialRegionId ?? null);

  // 地域ごとのイベント件数を集計
  const eventCounts = useMemo(() => countEventsByRegion(events), [events]);

  // 全国合計（ホーム画面サマリー表示用）
  const totalEvents = Object.values(eventCounts).reduce((s, c) => s + c, 0);

  // 選択中地域の情報
  const selectedRegion    = selectedRegionId ? REGION_BY_ID[selectedRegionId] : null;
  const supportedPrefs    = selectedRegionId ? getSupportedPrefsByRegion(selectedRegionId, events) : [];
  const totalEventCount   = supportedPrefs.reduce((s, p) => s + p.count, 0);
  const hasEvents         = totalEventCount > 0;

  // 選択中地域の「最初の対応都道府県ID」（イベントを見るボタン用）
  const firstSupportedPref = selectedRegionId
    ? (REGION_BY_ID[selectedRegionId]?.prefectures.find(p => SUPPORTED_PREFECTURES.has(p.id))?.id ?? null)
    : null;

  // 地域タップ：同じ地域を再タップしたら選択解除
  const handleRegionSelect = (id) => {
    setSelectedRegionId(prev => prev === id ? null : id);
  };

  return (
    <div style={{
      height: '100%', display: 'flex', flexDirection: 'column',
      background: 'var(--bg)', fontFamily: F.sans,
    }}>

      {/* ─ ヘッダー ─ */}
      <div style={{
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 16px)',
        paddingBottom: 14, color: '#fff', flexShrink: 0,
        background: primary,
      }}>
        {/* ── コンテンツ ── */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '0 20px',
        }}>
          <div style={{ minWidth: 0 }}>
            {/* タイトルを押すと 3D隊舎（試験公開）を新しいタブで開く。
                ホーム画面アプリ（iPhone）には戻るボタンが無いため同じ画面では開かない */}
            <a
              href={CORRIDOR_TRIAL_URL}
              target="_blank"
              rel="noopener"
              title="3D隊舎（試験公開）を開く"
              style={{
                display: 'block', color: 'inherit', textDecoration: 'none',
                fontFamily: F.serif, fontSize: 'clamp(16px, 5.2vw, 22px)', fontWeight: 600, letterSpacing: 1, marginTop: 4, whiteSpace: 'nowrap',
              }}
            >
              地本イベントナビ
            </a>
          </div>

          {/* ヘッダー右側ボタン群 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>

            {/* 大きさくらべ（基地・駐屯地の広さ・滑走路の長さを身近なものと比べる） */}
            <button
              onClick={() => setSizeOpen(true)}
              aria-label="基地・駐屯地の大きさくらべ"
              title="基地・駐屯地の広さを比較"
              style={{
                ...headerBtn,
              }}
            >
              {ICO.ruler('#fff', 18)}
              <span style={headerBtnLabel}>広さ比較</span>
            </button>

            {/* 現在地検索ボタン */}
            <button
              onClick={() => setNearbyOpen(true)}
              aria-label="現在地から近い地本・募集案内所の窓口を検索"
              title="近くの窓口（地本・地域事務所・募集案内所）を検索"
              style={{
                ...headerBtn,
              }}
            >
              {ICO.locator('#fff', 16)}
              <span style={headerBtnLabel}>窓口検索</span>
            </button>

            {/* 通知ベルボタン */}
            <button
              onClick={onOpenNotifications}
              aria-label={`通知${unreadCount > 0 ? `（未読${unreadCount}件）` : ''}`}
              style={{
                ...headerBtn, position: 'relative',
              }}
            >
              {ICO.bell('#fff', 16)}
              <span style={headerBtnLabel}>通知</span>
              {unreadCount > 0 && (
                <div style={{
                  position: 'absolute', top: -4, right: -4,
                  minWidth: 16, height: 16, borderRadius: 8,
                  background: '#ef4444', border: '2px solid rgba(0,0,0,0.4)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 9, color: '#fff', fontFamily: F.mono, fontWeight: 700,
                  padding: '0 3px',
                }}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </div>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ─ コンテンツ ─
           デスクトップは 地図（左） + 地域パネル（右）の2カラム。
           モバイル／タブレットは従来どおり 地図の下にカードを敷く1カラム。 */}
      <div style={{
        flex: 1, display: 'flex',
        flexDirection: isDesktop ? 'row' : 'column',
        overflow: 'hidden',
      }}>
        <ErrorBanner message={error} />

        {loading ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Spinner primary={primary} />
          </div>
        ) : (
          <>
            {/* ─ 地図エリア ─ */}
            <div style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: '8px 12px 4px',
              overflow: 'hidden',
            }}>
              <JapanMap
                eventCounts={eventCounts}
                selectedRegionId={selectedRegionId}
                onSelect={handleRegionSelect}
                primary={primary}
              />
            </div>


            {/* ─ 地域パネル ─
                 モバイル: 地図下の帯（高さ固定でマップリサイズを防ぐ）
                 デスクトップ: 右側の縦パネル。横に伸びきった帯にしない */}
            <div style={{
              flexShrink: 0,
              ...(isDesktop
                ? { width: 360, margin: '12px 16px 16px 0', alignSelf: 'stretch', overflowY: 'auto' }
                : { margin: '0 16px 8px' }),
              borderRadius: 14,
              border: `1px solid ${selectedRegion ? `${primary}33` : 'var(--border)'}`,
              background: selectedRegion ? `${primary}08` : 'var(--card)',
              overflow: isDesktop ? 'auto' : 'hidden',
            }}>
              {selectedRegion ? (
                <div style={{ padding: '12px 16px', minHeight: 104, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  {/* 地域名 + 2段数値 */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                    <div style={{ fontFamily: F.serif, fontSize: 18, fontWeight: 600, color: 'var(--text)', letterSpacing: 0.5 }}>
                      {selectedRegion.label}
                    </div>
                    {hasEvents ? (
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                          {supportedPrefs.length} 地本対応
                        </div>
                        <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--brand-fg)', lineHeight: 1.3 }}>
                          {totalEventCount} 件のイベント
                        </div>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>現在イベントなし</div>
                    )}
                  </div>

                  {/* イベントを見るボタン → 地方タブ（全地域）へ */}
                  <button
                    onClick={() => hasEvents && onOpenList(selectedRegion.id)}
                    disabled={!hasEvents}
                    style={{
                      width: '100%', height: 38, borderRadius: 10, border: 'none',
                      background: hasEvents ? primary : 'var(--border)',
                      color: hasEvents ? '#fff' : 'var(--text-muted)',
                      fontSize: 14, fontWeight: 600, fontFamily: F.sans,
                      cursor: hasEvents ? 'pointer' : 'default',
                      letterSpacing: 0.5, marginTop: 10,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    }}
                  >
                    {hasEvents ? (
                      <>{ICO.cal('#fff', 15)} イベントを見る</>
                    ) : (
                      '現在イベントなし'
                    )}
                  </button>

                  {/* デスクトップの縦パネルは下が大きく余るので、
                      「地本を選ぶ」と「直近のイベント」で埋める。
                      モバイルの帯レイアウトでは高さが足りないため出さない。 */}
                  {isDesktop && hasEvents && (
                    <RegionPanelDetail
                      prefs={supportedPrefs}
                      events={events}
                      primary={primary}
                      onOpenList={onOpenList}
                      onOpenDetail={onOpenDetail}
                    />
                  )}
                </div>
              ) : (
                /* 地域未選択時のガイド */
                <div style={{ padding: '12px 16px', minHeight: 104, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{
                      width: 36, height: 36, borderRadius: '50%',
                      background: `${primary}10`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      flexShrink: 0,
                    }}>
                      {ICO.map('var(--brand-fg)', 18)}
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                        地域を選択してください
                      </div>
                      {/* 地図の位置は幅で変わる（下=モバイル / 左=デスクトップ）ので
                          案内の矢印と操作語もそれに合わせる */}
                      <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 3 }}>
                        {isDesktop ? '← 左の地図をクリック' : '↑ 上の地図をタップ'}
                      </div>
                    </div>
                    {/* 全体サマリー */}
                    <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                      <div style={{ fontFamily: F.serif, fontSize: 22, fontWeight: 600, color: 'var(--brand-fg)', lineHeight: 1 }}>
                        {totalEvents}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                        件
                      </div>
                    </div>
                  </div>
                  {/* 全イベント一覧へのショートカット：引数なしで呼ぶことで全国（all）を確実に設定 */}
                  <button
                    onClick={() => onOpenList()}
                    style={{
                      width: '100%', height: 38, borderRadius: 8, border: `1px solid ${primary}44`,
                      background: `${primary}08`, color: 'var(--brand-fg)',
                      fontSize: 13, fontWeight: 600, fontFamily: F.sans,
                      cursor: 'pointer', letterSpacing: 0.5, marginTop: 10,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    }}
                  >
                    {ICO.cal('var(--brand-fg)', 14)} 全イベント一覧を見る
                  </button>
                  {/* 今週末のイベント（地図の下・右の余白を使って、開いてすぐ予定を立てられるようにする。2026-12-06） */}
                  <WeekendEvents events={events} isDesktop={isDesktop} primary={primary} onOpenDetail={onOpenDetail} />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <BottomTabBar
        active="home"
        onChange={id => {
          if (id === 'list')      onOpenList();
          else if (id === 'favorites') onOpenFavorites();
          else if (id === 'settings')  onOpenSettings();
        }}
        primary={primary}
      />

      {/* ── 近くの施設モーダル（ボトムシート）。一度開いたら閉じる動きのため置いたままにする ── */}
      {(nearbyOpen || nearbyLoaded) && (
        <Suspense fallback={null}>
          <NearbyOfficesModal
            isOpen={nearbyOpen}
            onClose={() => setNearbyOpen(false)}
            theme={theme}
            onOpenNearbyEvents={() => onOpenList('all')}
          />
        </Suspense>
      )}

      {/* ── 大きさくらべ（ボトムシート） ── */}
      {(sizeOpen || sizeLoaded) && (
        <Suspense fallback={null}>
          <SizeCompareModal isOpen={sizeOpen} onClose={() => setSizeOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}


// ─── 地域パネルの詳細（デスクトップのみ） ─────────────────────
// 地図右のパネルは縦に長く、地域名と «イベントを見る» だけでは大きく余る。
// 「どの地本か選ぶ」導線と「今すぐ見たい直近のイベント」を置いて埋める。
function RegionPanelDetail({ prefs, events, primary, onOpenList, onOpenDetail }) {
  // 開催予定のみを日付順に。上位5件をパネルに出す。
  const upcoming = useMemo(() => {
    const rows = [];
    for (const p of prefs) {
      for (const ev of (events[p.id] ?? [])) {
        if (!ev.ended && ev.date) rows.push({ ...ev, _prefLabel: p.label });
      }
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  }, [prefs, events]);

  return (
    <div style={{ marginTop: 16 }}>
      {/* ─ 地本を選ぶ ─
           イベント0件の地本も一覧に出す。見出しの「N 地本対応」と行数が
           食い違うと「対応しているのに出てこない」と誤解されるため。
           0件の行は淡色・非活性にして、押せる行と区別する。 */}
      {prefs.length > 0 && (
        <>
          <SectionLabel>地本を選ぶ</SectionLabel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 18 }}>
            {prefs.map(p => {
              const empty = p.count === 0;
              return (
                <button
                  key={p.id}
                  onClick={() => !empty && onOpenList(p.id)}
                  disabled={empty}
                  title={empty ? '現在このエリアの掲載イベントはありません' : undefined}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    width: '100%', padding: '9px 10px',
                    border: 'none', background: 'transparent',
                    cursor: empty ? 'default' : 'pointer',
                    borderRadius: 'var(--radius-element)',
                    fontFamily: F.sans, textAlign: 'left',
                  }}
                  onMouseEnter={e => { if (!empty) e.currentTarget.style.background = 'var(--sep)'; }}
                  onMouseLeave={e => { if (!empty) e.currentTarget.style.background = 'transparent'; }}
                >
                  <span style={{
                    fontSize: 13.5, fontWeight: 500,
                    color: empty ? 'var(--text-muted)' : 'var(--text)',
                  }}>{p.label}地本</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {empty ? (
                      <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>イベントなし</span>
                    ) : (
                      <>
                        <span style={{ fontSize: 13, color: 'var(--brand-fg)', fontWeight: 700, fontFamily: F.mono }}>{p.count}</span>
                        {ICO.chev('var(--icon-muted)', 14)}
                      </>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* ─ 直近のイベント ─ */}
      {upcoming.length > 0 && (
        <>
          <SectionLabel>直近のイベント</SectionLabel>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {upcoming.map(ev => {
              const { m, d } = splitDate(ev.date);
              return (
                <button
                  key={ev.id}
                  onClick={() => onOpenDetail?.(ev)}
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10,
                    width: '100%', padding: '9px 10px',
                    border: '1px solid var(--border)', background: 'var(--card)',
                    cursor: 'pointer', borderRadius: 'var(--radius-container)',
                    fontFamily: F.sans, textAlign: 'left',
                  }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = `${primary}55`; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; }}
                >
                  {/* 日付 */}
                  <span style={{
                    flexShrink: 0, minWidth: 34, textAlign: 'center',
                    display: 'flex', flexDirection: 'column', lineHeight: 1.1,
                  }}>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: F.mono }}>{m}月</span>
                    <span style={{ fontFamily: F.serif, fontSize: 17, fontWeight: 600, color: 'var(--brand-fg)' }}>{d}</span>
                  </span>
                  {/* 本文 */}
                  <span style={{ minWidth: 0, flex: 1 }}>
                    {/* 中止・延期・受付終了は見落とすと会場へ行ってしまうので、直近一覧でも示す */}
                    {ev.status && ev.status !== 'published' && (
                      <span style={{ display: 'block', marginBottom: 3 }}><StatusBadge status={ev.status} size="sm" /></span>
                    )}
                    <span style={{
                      display: 'block', fontSize: 13, color: 'var(--text)', fontWeight: 600,
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}>{ev.title}</span>
                    <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                      {ev._prefLabel}地本{ev.place ? ` ・ ${ev.place}` : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// 今週末（土日。日曜は当日だけ）に開催がかかるイベント。判定は個別ページ・一覧の「今週末」と同じ（shared/eventPage.cjs）
// モバイルは横スクロールの小さなカード、デスクトップは縦の一覧。0件なら何も出さない。終了時刻を過ぎた今日のイベントは出さない
function WeekendEvents({ events, isDesktop, primary, onOpenDetail }) {
  const today = jstTodayStr();
  const { sat, sun } = weekendRange(today);
  const rows = useMemo(() => {
    const now = Date.now();
    const out = [];
    for (const [pref, list] of Object.entries(events || {})) {
      if (!Array.isArray(list)) continue;
      for (const ev of list) {
        if (ev.ended || ev.status === 'cancelled' || ev.status === 'draft') continue;
        if (isWeekendEvent(ev, today) && !isFinishedToday(ev, now)) out.push({ ...ev, _prefLabel: PREFECTURE_INFO[ev.pref || pref]?.label ?? '' });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.time || '').localeCompare(String(b.time || '')));
  }, [events, today]);
  if (rows.length === 0) return null;
  const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  const range = sat === sun ? md(sat) : `${md(sat)}・${md(sun)}`;
  const shown = rows.slice(0, isDesktop ? 6 : 10);
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '0 2px 6px' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>今週末のイベント（{range}）</span>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{rows.length}件</span>
      </div>
      <div className={isDesktop ? undefined : 'jsdf-hscroll'} style={isDesktop
        ? { display: 'flex', flexDirection: 'column', gap: 6 }
        : { display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2, scrollbarWidth: 'none' }}>
        {shown.map(ev => {
          const { m, d } = splitDate(ev.date);
          return (
            <button key={ev.id} type="button" onClick={() => onOpenDetail?.(ev)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', cursor: 'pointer',
                flex: isDesktop ? undefined : '0 0 auto', width: isDesktop ? '100%' : 210,
                padding: '8px 10px', border: '1px solid var(--border)', background: 'var(--card)',
                borderRadius: 'var(--radius-container)', fontFamily: F.sans,
              }}>
              <span style={{ flexShrink: 0, minWidth: 32, textAlign: 'center', display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: F.mono }}>{m}月</span>
                <span style={{ fontFamily: F.serif, fontSize: 16, fontWeight: 600, color: 'var(--accent-fg)' }}>{d}</span>
              </span>
              <span style={{ minWidth: 0, flex: 1 }}>
                <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ev._prefLabel}{ev.place ? ` ・ ${ev.place}` : ''}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SectionLabel({ children }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, letterSpacing: 1,
      color: 'var(--text-muted)', margin: '0 0 6px 2px',
      fontFamily: F.sans,
    }}>{children}</div>
  );
}
