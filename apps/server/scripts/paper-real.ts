/**
 * A paper run of defaultSpec() on real Dhan data:
 *   npm run paper:real -w apps/server
 * Replays the last three completed trading sessions (core calendar) and
 * prints the report. Paper only: nothing is sent to Dhan except market-data
 * requests.
 */
import {
  MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MIN_PAPER_DAYS, buildReport, createPaperRun, defaultSpec, fastestTimeframe,
  historyFor, istDayStart, istTime, isTradingDay, previousTradingDay, specHash, stepPaperRun, strategySentence,
} from '@nct/core'
import { SIZING_BARS } from '@nct/core'
import { DhanFeed, historyNeeds } from '../src/dhan/DhanFeed'
import { runMain, setup } from '../src/dhan/setup'

runMain(async () => {
  const spec = defaultSpec()
  const symbols = [...new Set([spec.action.symbol, ...spec.conditions.flatMap(c => (c.kind === 'compare' ? [c.symbol, c.symbol2] : [c.symbol]))])]
  const { store, client, resolved, log } = await setup(symbols)

  const now = Date.now()
  let lastDay = isTradingDay(now) && now >= istTime(now, MARKET_CLOSE_MIN) ? istDayStart(now) : previousTradingDay(now)
  const end = istTime(lastDay, MARKET_CLOSE_MIN)
  for (let k = 1; k < MIN_PAPER_DAYS; k++) lastDay = previousTradingDay(lastDay)
  const start = istTime(lastDay, MARKET_OPEN_MIN)

  const needs = historyNeeds([
    ...spec.conditions.map(c => ({ timeframe: c.timeframe, count: historyFor(c) })),
    { timeframe: fastestTimeframe(spec), count: SIZING_BARS },
    { timeframe: '1m' as const, count: 1 },
  ], MIN_PAPER_DAYS)
  const feed = new DhanFeed(client, store, [...resolved.values()], { ...needs, log })
  await feed.prime(symbols, now)

  const { run } = stepPaperRun(createPaperRun(specHash(spec), start), spec, feed, end)
  const report = buildReport(run)

  console.log('\nStrategy:', strategySentence(spec).map(p => p.t).join(''))
  console.log('Spec hash:', run.specHash)
  console.log(`Window:    ${new Date(start).toISOString()} -> ${new Date(end).toISOString()}`)
  console.log('Run status:', run.status)
  console.table({
    tradingDays: report.tradingDays,
    checks: report.checks,
    signals: report.signals,
    rejections: report.rejections,
    trades: report.trades,
    winRate: report.winRate,
    netPnl: report.netPnl,
    avgPerTrade: report.avgPerTrade,
    maxDrawdown: report.maxDrawdown,
  })
  console.log(`Verdict: ${report.verdict}. ${report.message}`)
})
