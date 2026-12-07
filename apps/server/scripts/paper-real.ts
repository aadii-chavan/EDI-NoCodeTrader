/**
 * A paper run of defaultSpec(symbol, level) on real Dhan data:
 *   npm run paper:real -w apps/server
 *   npm run paper:real -w apps/server -- --symbol TCS --level 3500
 * The strategy buys when the daily price crosses above `level` (default: the
 * instrument's reference price). It replays the last three completed trading
 * sessions, prints the report and the symbol's last close. Paper only: the
 * only Dhan calls are market-data requests.
 */
import { parseArgs } from 'node:util'
import {
  INSTRUMENTS, defaultSpec, errorsOf, findInstrument, normSymbol, strategySentence, validateSpec,
} from '@nct/core'
import { paperRunOnRealData, specSymbols } from '../src/paperRun'
import { runMain, setup } from '../src/dhan/setup'

const ist = (t: number) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })

function usage(message: string): never {
  console.error(`${message}\nUsage: npm run paper:real -w apps/server -- [--symbol ${INSTRUMENTS.map(i => i.symbol.replace(' ', '')).join('|')}] [--level <price>]`)
  process.exit(2)
}

runMain(async () => {
  const { values } = parseArgs({ options: { symbol: { type: 'string' }, level: { type: 'string' } }, strict: true })
  const raw = values.symbol ?? 'RELIANCE'
  // Accept the trading symbol spelling too ("HDFCBANK" for "HDFC BANK").
  const ins = findInstrument(raw) ?? INSTRUMENTS.find(i => i.symbol.replace(/\s+/g, '') === normSymbol(raw).replace(/\s+/g, ''))
  if (!ins) usage(`Unknown symbol "${raw}".`)
  const level = values.level === undefined ? ins.refPrice : Number(values.level)
  if (!Number.isFinite(level) || level <= 0) usage(`--level must be a positive number, got "${values.level}".`)

  const spec = defaultSpec(ins.symbol, level)
  const problems = errorsOf(validateSpec(spec, INSTRUMENTS))
  if (problems.length) usage(problems.map(p => `${p.path}: ${p.message}`).join('\n'))

  const { client, store, instruments, log } = await setup(specSymbols(spec))
  const { run, report, window, lastClose } = await paperRunOnRealData(spec, { client, store, instruments, log }, Date.now())

  console.log('\nStrategy:', strategySentence(spec).map(p => p.t).join(''))
  console.log('Spec hash:', run.specHash)
  console.log(`Window:    ${ist(window.start)} -> ${ist(window.end)} IST (${window.sessions} sessions)`)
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
  if (lastClose) {
    const gap = ((lastClose.price - level) / level) * 100
    console.log(`Last close: ${lastClose.symbol} ${lastClose.price} (session of ${ist(lastClose.at).split(',')[0]}); level ${level} is ${Math.abs(gap).toFixed(2)}% ${gap >= 0 ? 'below' : 'above'} it`)
  } else {
    console.log(`Last close: no completed bar for ${ins.symbol}`)
  }
})
