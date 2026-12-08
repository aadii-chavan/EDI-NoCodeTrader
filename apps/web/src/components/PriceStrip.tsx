/** Last price, day change and today's intraday sparkline for one stock; "Market closed" with the last close and its date when closed. */
import { numIN } from '@nct/core'
import { C, F } from '../lib/theme'
import { inr, istClock, istDate } from '../lib/uiFormat'
import { sparkPoints } from '../server/priceStrip'
import { usePriceStrip } from '../server/usePriceStrip'
import type { ServerLink } from '../server/useServer'
import { Eyebrow } from './ui'

const note = { font: `500 12px/1.5 ${F.body}`, color: C.muted } as const
const W = 160
const H = 36

export function PriceStrip({ server, symbol, label }: { server: ServerLink; symbol: string; label?: string }) {
  const { view: v, retry } = usePriceStrip(server, symbol)
  if (server.status.state !== 'online' || !symbol) return null
  const up = v?.kind === 'ok' && (v.change ?? 0) >= 0
  const tone = v?.kind === 'ok' && v.change !== null ? (up ? C.pos : C.neg) : C.soft
  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '10px 18px', minHeight: 44 }} aria-live="polite">
      <Eyebrow>{label ?? 'Price'} · {symbol}</Eyebrow>
      {!v && <span className="nct-skeleton" style={{ width: 220, height: 22 }} aria-label="Loading price" />}
      {v?.kind === 'unavailable' && (
        <span role="alert" style={{ ...note, display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {v.open === false ? '' : 'Price unavailable: '}{v.message}
          <button type="button" className="nct-btn-quiet" onClick={retry}>Retry</button>
        </span>
      )}
      {v?.kind === 'ok' && (
        <>
          <span className="nct-figure" style={{ font: `700 22px/1 ${F.mono}` }}>{inr(v.price)}</span>
          {v.change !== null && v.changePct !== null && (
            <span className="nct-figure" style={{ font: `700 12.5px/1 ${F.mono}`, color: tone }}>
              {v.change >= 0 ? '+' : '−'}{numIN(Math.abs(v.change), 2, 2)} ({v.changePct >= 0 ? '+' : '−'}{numIN(Math.abs(v.changePct), 2, 2)}%)
            </span>
          )}
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={v.open ? "Today's 1-minute closes" : 'Last session 1-minute closes'} style={{ flex: 'none' }}>
            {v.spark.length >= 2
              ? <polyline points={sparkPoints(v.spark, W, H)} fill="none" stroke={tone} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
              : <line x1={2} x2={W - 2} y1={H / 2} y2={H / 2} stroke={C.line4} strokeDasharray="3 4" />}
          </svg>
          {v.open ? (
            <span style={{ ...note, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="nct-live-dot" aria-hidden /> <b style={{ color: C.greenInk }}>Market open</b>
              {v.at !== null && <> · at {istClock(v.at)} IST</>}
            </span>
          ) : (
            <span style={note}><b style={{ color: C.ink }}>Market closed</b> · last close{v.at !== null ? `, ${istDate(v.at)}` : ''}</span>
          )}
        </>
      )}
    </div>
  )
}
