/**
 * Pure indicator maths over OHLCV bars. Every function returns a series
 * aligned to the input bars, with null wherever there isn't enough history yet
 * (warm-up). No clock, no randomness, no I/O.
 *
 * Conventions:
 * - SMA / EMA: EMA is seeded with the SMA of its first `period` values.
 * - RSI and ATR use Wilder's smoothing, seeded with a simple mean.
 * - Bollinger Bands use the population standard deviation.
 * - VWAP resets at each IST trading session (calendar day in IST).
 */
import type { Bar } from './types'
import { indicatorSpec } from '../state/conditions'
import type { IndicatorId, IndicatorOperand } from '../state/conditions'

export type Series = (number | null)[]

const IST_OFFSET_MS = 330 * 60 * 1000
const DAY_MS = 86_400_000

const nulls = (n: number): Series => new Array<number | null>(n).fill(null)

/** First index from which every later value is non-null, or -1. */
function firstValid(values: Series): number {
  for (let i = 0; i < values.length; i++) if (values[i] !== null) return i
  return -1
}

export function smaOf(values: Series, period: number): Series {
  const out = nulls(values.length)
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0
    let ok = true
    for (let k = i - period + 1; k <= i; k++) {
      const v = values[k]
      if (v === null) { ok = false; break }
      sum += v
    }
    if (ok) out[i] = sum / period
  }
  return out
}

/** Exponential smoothing seeded with the mean of the first `period` values (from the first non-null). */
function smoothed(values: Series, period: number, alpha: number): Series {
  const out = nulls(values.length)
  const f = firstValid(values)
  if (f < 0 || f + period > values.length) return out
  let sum = 0
  for (let k = f; k < f + period; k++) {
    const v = values[k]
    if (v === null) return out
    sum += v
  }
  let prev = sum / period
  out[f + period - 1] = prev
  for (let i = f + period; i < values.length; i++) {
    const v = values[i]
    if (v === null) return out
    prev = prev + alpha * (v - prev)
    out[i] = prev
  }
  return out
}

export const emaOf = (values: Series, period: number) => smoothed(values, period, 2 / (period + 1))
export const wilderOf = (values: Series, period: number) => smoothed(values, period, 1 / period)

const closes = (bars: Bar[]): Series => bars.map(b => b.c)
const volumes = (bars: Bar[]): Series => bars.map(b => b.v)

export function rsi(bars: Bar[], period: number): Series {
  const out = nulls(bars.length)
  if (bars.length <= period) return out
  const gains: Series = [null]
  const losses: Series = [null]
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].c - bars[i - 1].c
    gains.push(Math.max(d, 0))
    losses.push(Math.max(-d, 0))
  }
  const g = wilderOf(gains, period)
  const l = wilderOf(losses, period)
  for (let i = 0; i < bars.length; i++) {
    const ag = g[i]
    const al = l[i]
    if (ag === null || al === null) continue
    out[i] = al === 0 ? (ag === 0 ? 50 : 100) : 100 - 100 / (1 + ag / al)
  }
  return out
}

export function macd(bars: Bar[], fast: number, slow: number, signal: number) {
  const f = emaOf(closes(bars), fast)
  const s = emaOf(closes(bars), slow)
  const line: Series = f.map((v, i) => (v === null || s[i] === null ? null : v - (s[i] as number)))
  const sig = emaOf(line, signal)
  const hist: Series = line.map((v, i) => (v === null || sig[i] === null ? null : v - (sig[i] as number)))
  return { macd: line, signal: sig, histogram: hist }
}

export function bbands(bars: Bar[], period: number, stdDev: number) {
  const c = closes(bars)
  const mid = smaOf(c, period)
  const upper = nulls(bars.length)
  const lower = nulls(bars.length)
  for (let i = 0; i < bars.length; i++) {
    const m = mid[i]
    if (m === null) continue
    let ss = 0
    for (let k = i - period + 1; k <= i; k++) ss += ((c[k] as number) - m) ** 2
    const sd = Math.sqrt(ss / period)
    upper[i] = m + stdDev * sd
    lower[i] = m - stdDev * sd
  }
  return { upper, middle: mid, lower }
}

export function trueRange(bars: Bar[]): Series {
  return bars.map((b, i) => {
    if (i === 0) return b.h - b.l
    const pc = bars[i - 1].c
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc))
  })
}

export const atr = (bars: Bar[], period: number) => wilderOf(trueRange(bars), period)

/** SuperTrend line (price scale): the lower band in an uptrend, the upper band in a downtrend. */
export function supertrend(bars: Bar[], period: number, multiplier: number): Series {
  const out = nulls(bars.length)
  const a = atr(bars, period)
  let fu = 0
  let fl = 0
  let up = true
  let started = false
  for (let i = 0; i < bars.length; i++) {
    const ai = a[i]
    if (ai === null) continue
    const b = bars[i]
    const hl2 = (b.h + b.l) / 2
    const bu = hl2 + multiplier * ai
    const bl = hl2 - multiplier * ai
    if (!started) {
      fu = bu
      fl = bl
      up = b.c >= hl2
      started = true
    } else {
      const pc = bars[i - 1].c
      fu = bu < fu || pc > fu ? bu : fu
      fl = bl > fl || pc < fl ? bl : fl
      up = up ? b.c >= fl : b.c > fu
    }
    out[i] = up ? fl : fu
  }
  return out
}

/** Session VWAP from the typical price (h + l + c) / 3, reset every IST calendar day. */
export function vwap(bars: Bar[]): Series {
  const out = nulls(bars.length)
  let day = -1
  let pv = 0
  let vol = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const d = Math.floor((b.t + IST_OFFSET_MS) / DAY_MS)
    if (d !== day) {
      day = d
      pv = 0
      vol = 0
    }
    pv += ((b.h + b.l + b.c) / 3) * b.v
    vol += b.v
    out[i] = vol > 0 ? pv / vol : null
  }
  return out
}

/** Stochastic: raw %K over `k` bars, smoothed by `smooth`; %D is an SMA of %K over `d`. A flat range reads 50. */
export function stoch(bars: Bar[], k: number, d: number, smooth: number) {
  const raw = nulls(bars.length)
  for (let i = k - 1; i < bars.length; i++) {
    let hh = -Infinity
    let ll = Infinity
    for (let j = i - k + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].h)
      ll = Math.min(ll, bars[j].l)
    }
    raw[i] = hh === ll ? 50 : ((bars[i].c - ll) / (hh - ll)) * 100
  }
  const pk = smaOf(raw, smooth)
  return { k: pk, d: smaOf(pk, d) }
}

/** The series an indicator operand refers to (its selected line). Multipliers are applied by the evaluator. */
export function indicatorSeries(op: IndicatorOperand, bars: Bar[]): Series {
  const p = op.params
  switch (op.indicator) {
    case 'price': return closes(bars)
    case 'volume': return volumes(bars)
    case 'avg_volume': return smaOf(volumes(bars), p.period)
    case 'sma': return smaOf(closes(bars), p.period)
    case 'ema': return emaOf(closes(bars), p.period)
    case 'rsi': return rsi(bars, p.period)
    case 'macd': {
      const m = macd(bars, p.fast, p.slow, p.signal)
      return op.line === 'signal' ? m.signal : op.line === 'histogram' ? m.histogram : m.macd
    }
    case 'bbands': {
      const b = bbands(bars, p.period, p.stdDev)
      return op.line === 'upper' ? b.upper : op.line === 'lower' ? b.lower : b.middle
    }
    case 'supertrend': return supertrend(bars, p.period, p.multiplier)
    case 'vwap': return vwap(bars)
    case 'atr': return atr(bars, p.period)
    case 'stoch': {
      const s = stoch(bars, p.k, p.d, p.smooth)
      return op.line === 'd' ? s.d : s.k
    }
  }
}

/**
 * Bars needed before an indicator's slowest line has its first value. Add one
 * for a cross (it compares the previous bar too) and the look-back for % moves.
 */
export function warmupBars(indicator: IndicatorId, params: Record<string, number>): number {
  const spec = indicatorSpec(indicator)
  const p = { ...Object.fromEntries(spec.params.map(x => [x.key, x.default])), ...params }
  switch (indicator) {
    case 'price':
    case 'volume':
    case 'vwap':
      return 1
    case 'rsi':
      return p.period + 1
    case 'macd':
      return p.slow + p.signal - 1
    case 'stoch':
      return p.k + p.smooth - 1 + p.d - 1
    default:
      return p.period
  }
}
