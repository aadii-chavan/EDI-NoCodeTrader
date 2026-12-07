/**
 * Builder panels that use the NoCodeTrader server. Each renders nothing
 * useful without a server, and the rest of the builder is unchanged.
 */
import { rupees } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import { C, F } from '../lib/theme'
import { istClock, istDate } from '../lib/uiFormat'
import { Eyebrow, Section } from './ui'
import { usePrice } from '../server/usePrice'
import type { ServerLink } from '../server/useServer'

export const smallNote = { font: `500 12px/1.6 ${F.body}`, color: C.muted } as const

/** The strategy symbol's price from the server: live while open, last close while closed. */
export function RealPrice({ server, spec }: { server: ServerLink; spec: StrategySpec }) {
  const symbol = spec.action.symbol
  const v = usePrice(server, symbol)
  if (server.status.state !== 'online') return null
  return (
    <Section style={{ boxShadow: undefined, padding: '20px 26px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 14 }}>
        <Eyebrow>Real price · {symbol}</Eyebrow>
        {!v && <span style={smallNote}>Loading…</span>}
        {v?.kind === 'live' && (
          <>
            <span style={{ font: `700 24px/1 ${F.mono}` }}>{rupees(v.price)}</span>
            <span style={{ ...smallNote, color: C.green, fontWeight: 700 }}>● Market open</span>
            {v.at !== null && <span style={smallNote}>at {istClock(v.at)} IST</span>}
          </>
        )}
        {v?.kind === 'closed' && (
          <>
            <span style={{ ...smallNote, fontWeight: 700, color: C.ink }}>Market closed</span>
            {v.lastClose !== null && (
              <>
                <span style={{ font: `700 20px/1 ${F.mono}` }}>{rupees(v.lastClose)}</span>
                <span style={smallNote}>last close{v.closeAt !== null ? `, ${istDate(v.closeAt)}` : ''}</span>
              </>
            )}
            {v.note && <span style={smallNote}>{v.note}</span>}
          </>
        )}
        {v?.kind === 'unavailable' && <span style={smallNote}>Price unavailable: {v.message}</span>}
      </div>
    </Section>
  )
}
