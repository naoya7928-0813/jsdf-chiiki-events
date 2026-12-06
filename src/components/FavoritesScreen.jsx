import { useMemo } from 'react';
import { ICO } from './Icons';
import { BottomTabBar, F, splitDate, StatusBadge } from './Shared';
import { ChangeFlags } from './EventChanges';
import { SUPPORTED_PREFECTURES, PREFECTURE_INFO } from '../data/regionMap';
import { useIsDesktop } from '../hooks/useBreakpoint';
import { deadlineDaysUntil, daysUntil, daysLabel, daysColor, daysFgColor, jstTodayStr } from '../utils/date';
import { isFinishedToday } from '../../shared/eventStatus.cjs';

// ─── お気に入り一覧画面 ───────────────────────────────────────
// DetailScreen でスター登録したイベントを一覧表示する。
// ListScreen と同じカード形式を使用。
export default function FavoritesScreen({
  events, favorites, applied, theme,
  onOpenDetail, onBack,
  onOpenHome, onOpenList, onOpenRegion, onOpenSettings,
}) {
  const { primary, accent } = theme;
  const isDesktop = useIsDesktop();

  // favorites は Set<string>（イベントID）
  const favEvents = useMemo(() => {
    const all = [];
    for (const prefId of SUPPORTED_PREFECTURES) {
      const info  = PREFECTURE_INFO[prefId];
      const label = info ? `${info.label}地本` : prefId;
      for (const ev of (events[prefId] ?? [])) {
        all.push({ ...ev, regionLabel: label });
      }
    }
    return all
      .filter(ev => favorites.has(ev.id))
      .sort((a, b) => new Date(a.date) - new Date(b.date));
  }, [events, favorites]);

  return (
    <div style={{
      height: '100%', display: 'flex', flexDirection: 'column',
      background: 'var(--bg)', fontFamily: F.sans,
    }}>
      {/* ヘッダー */}
      <div style={{
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 16px)',
        paddingBottom: 14, background: primary, color: '#fff', flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 20px 10px' }}>
          <div>
            <div style={{ fontFamily: F.serif, fontSize: 19, fontWeight: 600, letterSpacing: 1, marginTop: 2 }}>お気に入り</div>
          </div>
          {/* 件数バッジ */}
          {favEvents.length > 0 && (
            <div style={{
              padding: '4px 12px', borderRadius: 12,
              background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.25)',
              fontSize: 12, color: '#fff', fontFamily: F.mono, fontWeight: 600,
            }}>
              {favEvents.length}件
            </div>
          )}
        </div>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch', paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 60px)' }}>
        {favEvents.length === 0 ? (
          <EmptyState primary={primary} accent={accent} onOpenList={onOpenList} />
        ) : (
          // デスクトップは1列だとカードが横に伸びきるのでグリッドに畳む。
          // minmax(340px, 1fr) で幅に応じて2〜3列に自動で変わる。
          <div style={isDesktop ? {
            padding: '16px 20px 8px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
            gap: 12,
            alignContent: 'start',
          } : { padding: '12px 0 8px' }}>
            {favEvents.map(ev => (
              <FavCard
                key={ev.id}
                ev={ev}
                primary={primary}
                accent={accent}
                applied={applied}
                onTap={onOpenDetail}
                inGrid={isDesktop}
              />
            ))}
          </div>
        )}
      </div>

      <BottomTabBar
        active="favorites"
        onChange={id => {
          if (id === 'home')     onOpenHome();
          else if (id === 'list') onOpenList();
          else if (id === 'settings') onOpenSettings();
        }}
        primary={primary}
      />
    </div>
  );
}

// ─── お気に入りカード（ListScreen と同形式） ─────────────────
function FavCard({ ev, primary, accent, applied, onTap, inGrid = false }) {
  const { m, d }  = splitDate(ev.date);
  const endSplit  = ev.endDate ? splitDate(ev.endDate) : null;
  const isWeekend = /[土日祝]/.test(ev.weekday);
  const dateColor = isWeekend ? 'var(--accent-fg)' : 'var(--brand-fg)';
  const todayStr  = jstTodayStr();
  const isOngoing = !!(ev.endDate && ev.date < todayStr);
  const dlDays    = deadlineDaysUntil(ev.deadline);
  const showDl    = dlDays != null && dlDays >= 0 && dlDays <= 3;
  const eventDays = daysUntil(ev.endDate || ev.date);
  const finishedToday = isFinishedToday(ev);
  const showEvent = !isOngoing && eventDays >= 0 && eventDays <= 7;

  return (
    <div
      onClick={() => onTap(ev)}
      role="button" tabIndex={0}
      onKeyDown={e => e.key === 'Enter' && onTap(ev)}
      style={{
        // グリッド時は gap が間隔を持つので、カード自身のマージンは外す
        background: 'var(--card)', margin: inGrid ? 0 : '0 16px 10px', borderRadius: 12,
        border: `1px solid ${accent}33`, cursor: 'pointer',
        boxShadow: '0 1px 2px rgba(11,37,69,0.04),0 2px 8px rgba(11,37,69,0.05)',
      }}
    >
      <div style={{ display: 'flex', padding: '14px 16px', gap: 14 }}>
        {/* 日付バッジ */}
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          minWidth: 50, borderRight: '1px solid var(--border)', paddingRight: 12,
        }}>
          <div style={{ fontSize: 11, color: dateColor, fontFamily: F.mono, letterSpacing: 0.5, fontWeight: 500 }}>
            {endSplit && endSplit.m !== m ? `${m}〜${endSplit.m}月` : `${m}月`}
          </div>
          <div style={{ fontFamily: F.serif, fontSize: endSplit ? 18 : 28, fontWeight: 600, lineHeight: 1, color: dateColor, marginTop: 2 }}>
            {endSplit ? `${d}〜${endSplit.d}日` : d}
          </div>
          {ev.weekday && (
            <div style={{ fontSize: 11, marginTop: 3, color: dateColor, fontWeight: 600 }}>
              {ev.endWeekday ? `${ev.weekday}〜${ev.endWeekday}` : ev.weekday}
            </div>
          )}
        </div>

        {/* テキスト */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {/* 中止・延期・受付終了と変更のお知らせ。お気に入りは「行く予定」のものなので特に見落とさせない */}
            <StatusBadge status={ev.status} size="sm" />
            <ChangeFlags ev={ev} />
            {ev.ended && (
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 3, background: '#6b7280', color: '#fff', letterSpacing: 0.5 }}>終了済み</span>
            )}
            <span style={{
              fontSize: 12, fontWeight: 600, padding: '2px 8px',
              borderRadius: 3, background: 'var(--tag-bg)', color: 'var(--brand-fg)', letterSpacing: 0.5,
            }}>{ev.category}</span>
            {ev.tag && <span style={{ fontSize: 12, color: 'var(--text-sub)' }}>{ev.tag}</span>}
            {applied?.has(ev.id) && (
              <span style={{
                fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 3,
                background: '#16a34a', color: '#fff',
                fontFamily: F.mono, letterSpacing: 0.5, flexShrink: 0,
              }}>✓ 申請済</span>
            )}
            {isOngoing && (
              <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 3, background: '#22c55e22', color: '#15803d', fontFamily: F.mono }}>
                開催中
              </span>
            )}
            {showDl && (
              <span style={{
                fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 3,
                background: '#f9731622', color: '#f97316', fontFamily: F.mono, letterSpacing: 0.5,
              }}>
                締切 {daysLabel(dlDays, 'deadline')}
              </span>
            )}
            {showEvent && !showDl && (
              <span style={{
                fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 3,
                background: finishedToday ? '#6b7280' : `${daysColor(eventDays, primary, accent)}18`,
                color: finishedToday ? '#fff' : daysFgColor(eventDays), fontFamily: F.mono, letterSpacing: 0.5,
              }}>
                {finishedToday ? '本日終了' : daysLabel(eventDays, 'event')}
              </span>
            )}
            {/* 地本ラベル */}
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: F.mono, marginLeft: 'auto' }}>
              {ev.regionLabel}
            </span>
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)', lineHeight: 1.45, letterSpacing: 0.2, marginBottom: 6 }}>
            {ev.title}
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5, fontSize: 13, color: 'var(--text-sub)' }}>
            <span style={{ flexShrink: 0, display: 'flex', marginTop: 1 }}>{ICO.pin('var(--text-sub)', 13)}</span>
            {ev.place}
          </div>
        </div>

        {/* 右カラム：スター ＋ chevron */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, flexShrink: 0 }}>
          {/* お気に入りスター（大きく・背景付き） */}
          <div style={{
            width: 36, height: 36, borderRadius: '50%',
            background: `${accent}1a`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {ICO.star('var(--accent-fg)', 20, 'var(--accent-fg)')}
          </div>
          {ICO.chev('var(--icon-muted)', 12)}
        </div>
      </div>
    </div>
  );
}

// ─── 空状態 ───────────────────────────────────────────────────
function EmptyState({ primary, accent, onOpenList }) {
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      padding: '60px 32px', textAlign: 'center',
    }}>
      {ICO.star('var(--icon-muted)', 44)}
      <div style={{
        fontSize: 15, color: 'var(--text-muted)',
        fontFamily: F.sans, marginTop: 16, fontWeight: 500,
      }}>
        お気に入りはまだありません
      </div>
      <div style={{
        fontSize: 12, color: 'var(--text-muted)',
        marginTop: 12, lineHeight: 1.9, textAlign: 'left',
        background: 'var(--card)', borderRadius: 10, padding: '12px 16px',
        border: '1px solid var(--border)',
      }}>
        <div style={{ marginBottom: 4, fontWeight: 600, color: 'var(--text)', fontSize: 11 }}>登録方法</div>
        <div>① 一覧からイベントをタップ</div>
        <div>② 詳細画面の右上{' '}
          <span style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
            {ICO.star('var(--accent-fg)', 13, 'none')}
          </span>
          {' '}をタップして登録
        </div>
        <div>③ このページに保存されます</div>
      </div>
      {/* 説明を読んだあと、そのまま一覧へ進めるように（2026-12-06） */}
      {onOpenList && (
        <button
          type="button"
          onClick={onOpenList}
          style={{
            marginTop: 18, minHeight: 44, padding: '10px 22px', borderRadius: 10,
            border: 'none', background: primary, color: '#fff', cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 8,
            fontSize: 14, fontWeight: 700, fontFamily: F.sans,
          }}
        >
          {ICO.cal('#fff', 15)}
          イベント一覧を見る
        </button>
      )}
    </div>
  );
}
