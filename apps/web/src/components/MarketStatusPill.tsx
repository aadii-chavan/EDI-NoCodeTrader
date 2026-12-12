import { useEffect, useState } from 'react'
import { C, F } from '../lib/theme'
import { istParts } from '@nct/core'
import { marketStatus, statusRefreshMs } from '../lib/marketStatus'

/** "Market open · closes in 2h 05m" / "Market closed · opens in 17h 45m", from the holiday list and the session. */
export function MarketStatusPill({ clock = Date.now, demo = false }: { clock?: () => number; demo?: boolean }) {
  const [now, setNow] = useState(() => clock())
  const s = marketStatus(now)
  useEffect(() => {
    // On the demo's replay clock, minutes pass in a second or two.
    const t = setTimeout(() => setNow(clock()), demo ? 1_000 : statusRefreshMs(now, s))
    return () => clearTimeout(t)
  }, [now, s, clock, demo])
  return (
    <div
      role="status"
      title={s.detail}
      aria-label={`${s.text}. ${s.detail}`}
      style={{
        display: 'flex', alignItems: 'center', gap: 9, padding: '11px 16px 11px 13px', borderRadius: 999,
        background: C.surface, border: `1px solid ${C.line3}`, color: C.ink,
      }}
    >
      {s.open ? <span className="nct-live-dot" aria-hidden /> : <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: C.faint }} />}
      <span className="nct-figure" style={{ font: `700 11px/1 ${F.body}`, letterSpacing: '.06em', whiteSpace: 'nowrap' }}>{s.text}</span>
      {demo && (
        <span className="nct-figure" title="The demo's replay clock (market time)" style={{ font: `600 11px/1 ${F.body}`, color: C.muted, whiteSpace: 'nowrap' }}>
          · replay {istClock(now)} IST
        </span>
      )}
    </div>
  )
}

/** HH:MM IST. */
function istClock(t: number): string {
  const m = Math.floor(istParts(t).minutes)
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
