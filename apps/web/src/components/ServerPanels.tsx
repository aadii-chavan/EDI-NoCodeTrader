/**
 * Builder panels that use the NoCodeTrader server. Each renders nothing
 * useful without a server, and the rest of the builder is unchanged.
 */
import { rupees } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import { C, F, NEG } from '../lib/theme'
import { istClock, istDate } from '../lib/uiFormat'
import { Eyebrow, PrimaryBtn, Section } from './ui'
import { PaperReportView } from './PaperReportView'
import { runPollText } from '../server/poll'
import { useRealDataRun } from '../server/useRuns'
import { usePrice } from '../server/usePrice'
import type { ServerLink } from '../server/useServer'

const smallNote = { font: `500 12px/1.6 ${F.body}`, color: C.muted } as const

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

/** Sends the strategy to POST /runs and shows the result: a paper run on real data, not a backtest. */
export function RealDataRun({ server, spec, blocked }: { server: ServerLink; spec: StrategySpec; blocked: string | null }) {
  const run = useRealDataRun(server)
  const s = run.state
  if (server.status.state !== 'online') return null
  const busy = s.phase === 'starting' || s.phase === 'polling'
  return (
    <Section style={{ boxShadow: undefined }}>
      <Eyebrow>Paper run on real data · not a backtest</Eyebrow>
      <p style={{ ...smallNote, margin: '10px 0 16px', maxWidth: 640 }}>
        The server steps this strategy through the paper engine on the last completed sessions of real market data,
        one bar at a time, exactly as a paper run would. No orders are placed. It is not a backtest: no parameters are fitted.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        <PrimaryBtn onClick={() => run.start(spec)} disabled={busy || !!blocked}>
          {busy ? 'Running on real data…' : 'Run on real data'}
        </PrimaryBtn>
        {blocked && !busy && <span style={{ ...smallNote, color: NEG }}>{blocked}</span>}
        {s.phase !== 'idle' && <span style={{ ...smallNote, color: s.phase === 'failed' ? NEG : C.muted }}>{runPollText(s)}</span>}
      </div>
      {s.phase === 'complete' && s.info.summary && (
        <div style={{ marginTop: 16, font: `500 13px/1.7 ${F.body}`, color: C.ink }}>
          <div style={smallNote}>
            Real data, {s.info.summary.window.sessions.length} session(s): {istDate(s.info.summary.window.start)} to {istDate(s.info.summary.window.end)}
            {s.info.summary.lastClose ? ` · last close ${s.info.summary.lastClose.symbol} ${rupees(s.info.summary.lastClose.price)}` : ''}
          </div>
          <PaperReportView r={s.info.summary.report} title="Paper run on real data" />
        </div>
      )}
    </Section>
  )
}
