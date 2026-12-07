import type { PaperReport } from '@nct/core'
import { C } from '../lib/theme'
import { signedRupees } from '../lib/uiFormat'

/** A paper run's report as plain text: the simulated paper run and the run on real data share it. */
export function PaperReportView({ r, title }: { r: PaperReport; title: string }) {
  const money = signedRupees
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontWeight: 700 }}>{title} — {r.verdict.replace('_', ' ')}</div>
      <div>{r.message}</div>
      <div>
        {r.tradingDays} trading days · {r.checks} checks · {r.signals} signals · {r.rejections} rejections ·{' '}
        {r.trades} trades · win rate {Math.round(r.winRate * 100)}% · net {money(r.netPnl)} after costs ·{' '}
        avg {money(r.avgPerTrade)} per trade · max drawdown {money(r.maxDrawdown)}
        {r.worstTrade ? ` · worst trade ${money(r.worstTrade.netPnl)}` : ''}
      </div>
      {r.smallSample && <div style={{ color: C.muted }}>Small sample (fewer than 10 trades).</div>}
    </div>
  )
}
