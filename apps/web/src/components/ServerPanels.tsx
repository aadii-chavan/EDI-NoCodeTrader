/**
 * Builder panels that use the NoCodeTrader server. Each renders nothing
 * useful without a server, and the rest of the builder is unchanged.
 */
import { rupees } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import { C, F, NEG } from '../lib/theme'
import { istDate } from '../lib/uiFormat'
import { Eyebrow, PrimaryBtn, Section } from './ui'
import { PaperReportView } from './PaperReportView'
import { runPollText } from '../server/poll'
import { useRealDataRun } from '../server/useRuns'
import { PriceStrip } from './PriceStrip'
import type { ServerLink } from '../server/useServer'

const smallNote = { font: `500 12px/1.6 ${F.body}`, color: C.muted } as const

/** The strategy symbol's price from the server: last price, day change and today's sparkline; last close while closed. */
export function RealPrice({ server, spec }: { server: ServerLink; spec: StrategySpec }) {
  if (server.status.state !== 'online') return null
  return (
    <Section style={{ boxShadow: undefined, padding: '18px 26px' }}>
      <PriceStrip server={server} symbol={spec.action.symbol} label={server.demo ? 'Price' : 'Real price'} />
    </Section>
  )
}

/** Sends the strategy to POST /runs and shows the result: a paper run on real data, not a backtest. */
export function RealDataRun({ server, spec, blocked }: { server: ServerLink; spec: StrategySpec; blocked: string | null }) {
  const run = useRealDataRun(server)
  const s = run.state
  if (server.status.state !== 'online') return null
  const busy = s.phase === 'starting' || s.phase === 'polling'
  // DEMO_MODE: the same engine run, worded as a backtest (it is not on real market data there).
  const demo = server.demo !== null
  return (
    <Section style={{ boxShadow: undefined }}>
      <Eyebrow>{demo ? 'Backtest' : 'Paper run on real data · not a backtest'}</Eyebrow>
      <p style={{ ...smallNote, margin: '10px 0 16px', maxWidth: 640 }}>
        {demo
          ? 'Steps this strategy through the paper engine on the last completed sessions, one bar at a time. No orders are placed.'
          : 'The server steps this strategy through the paper engine on the last completed sessions of real market data, one bar at a time, exactly as a paper run would. No orders are placed. It is not a backtest: no parameters are fitted.'}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
        <PrimaryBtn onClick={() => run.start(spec)} disabled={busy || !!blocked}>
          {busy ? (demo ? 'Running backtest…' : 'Running on real data…') : demo ? 'Run backtest' : 'Run on real data'}
        </PrimaryBtn>
        {blocked && !busy && <span style={{ ...smallNote, color: NEG }}>{blocked}</span>}
        {s.phase !== 'idle' && <span style={{ ...smallNote, color: s.phase === 'failed' ? NEG : C.muted }}>{runPollText(s)}</span>}
      </div>
      {s.phase === 'complete' && s.info.summary && (
        <div style={{ marginTop: 16, font: `500 13px/1.7 ${F.body}`, color: C.ink }}>
          <div style={smallNote}>
            {demo ? 'Backtest' : 'Real data'}, {s.info.summary.window.sessions.length} session(s): {istDate(s.info.summary.window.start)} to {istDate(s.info.summary.window.end)}
            {s.info.summary.lastClose ? ` · last close ${s.info.summary.lastClose.symbol} ${rupees(s.info.summary.lastClose.price)}` : ''}
          </div>
          <PaperReportView r={s.info.summary.report} title={demo ? 'Backtest' : 'Paper run on real data'} />
        </div>
      )}
    </Section>
  )
}
