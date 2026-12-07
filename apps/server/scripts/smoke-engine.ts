/**
 * Smoke test: runs the real engine in Node. A paper run of defaultSpec() on
 * the deterministic FixtureFeed is stepped over three full trading days and
 * its report is printed. No network, no storage, no secrets: the start time is
 * fixed, so the output is the same on every run.
 */
import {
  FixtureFeed, INSTRUMENTS, MARKET_CLOSE_MIN, MARKET_OPEN_MIN, MIN_PAPER_DAYS, buildReport, createPaperRun,
  defaultSpec, istTime, nextTradingDay, specHash, stepPaperRun, strategySentence,
} from '@nct/core'

/** Mon 7 Sep 2026 (IST): the first of three consecutive trading days. */
const FIRST_DAY = Date.UTC(2026, 8, 7)

const spec = defaultSpec()
const feed = new FixtureFeed(INSTRUMENTS)
let lastDay = FIRST_DAY
for (let k = 1; k < MIN_PAPER_DAYS; k++) lastDay = nextTradingDay(lastDay)
const start = istTime(FIRST_DAY, MARKET_OPEN_MIN)
const end = istTime(lastDay, MARKET_CLOSE_MIN)

const { run } = stepPaperRun(createPaperRun(specHash(spec), start), spec, feed, end)
const report = buildReport(run)

console.log('Strategy:', strategySentence(spec).map(p => p.t).join(''))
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

if (run.status !== 'complete') {
  console.error('Smoke test failed: the paper run did not complete.')
  process.exit(1)
}
