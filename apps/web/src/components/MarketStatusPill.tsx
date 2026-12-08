import { useEffect, useState } from 'react'
import { C, F } from '../lib/theme'
import { marketStatus, statusRefreshMs } from '../lib/marketStatus'

/** "Market open · closes in 2h 05m" / "Market closed · opens in 17h 45m", from the holiday list and the session. */
export function MarketStatusPill() {
  const [now, setNow] = useState(() => Date.now())
  const s = marketStatus(now)
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), statusRefreshMs(now, s))
    return () => clearTimeout(t)
  }, [now, s])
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
    </div>
  )
}
