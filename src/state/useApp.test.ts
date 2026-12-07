import { describe, expect, it } from 'vitest'
import { createStrategy } from './strategy'
import type { AppState } from './types'
import { decisionOf, initialState, routeOf, sessionOf, withRoute } from './useApp'
import { propsFromUrl } from './propsFromUrl'
import { fmtValue } from '../lib/format'
import { istClock, istDate, signedRupees } from '../lib/uiFormat'
import { DAY_MS, IST_OFFSET_MS, TIMEFRAME_MINUTES } from '../engine/market'

const NOW = Date.parse('2026-09-14T06:00:00Z')
const session = { name: 'Ana', email: 'ana@x.com', broker: 'Upstox', connectedAt: NOW - 60_000 }
const a = createStrategy({ id: 'a', now: NOW })
const b = { ...createStrategy({ id: 'b', now: NOW }), status: 'paused' as const, live: null, paper: null }
const state = (): AppState =>
  initialState({}, session, { strategies: [a, b], note: '' }, 'ana@x.com', NOW)

describe('useApp pure parts', () => {
  it('builds the first state from the session and the loaded strategies', () => {
    const s = state()
    expect(s).toMatchObject({
      signedIn: true, brokerLinked: true, brokerName: 'Upstox', brokerConnectedAt: NOW - 60_000,
      connLost: null, owner: 'ana@x.com', now: NOW, readAt: NOW,
    })
    expect(s.strategies.map(x => x.id)).toEqual(['a', 'b'])
    // A disconnected session still opens the app, marked as lost.
    const lost = initialState({}, { ...session, broker: null, connectionLost: true }, { strategies: [], note: '' }, 'ana@x.com', NOW)
    expect(lost).toMatchObject({ brokerLinked: true, connLost: true })
    // No session: the log-in form, nothing loaded.
    expect(initialState({}, null, { strategies: [], note: '' }, null, NOW)).toMatchObject({ signedIn: false, stage: 'login' })
  })

  it('puts the open strategy in the route and opens a strategy from one', () => {
    const s = withRoute(state(), { stage: 'app', screen: 'builder', brokerStep: 'select', id: 'b' })
    expect(s.selectedId).toBe('b')
    expect(routeOf(s)).toMatchObject({ screen: 'builder', id: 'b' })
    const m = withRoute(s, { stage: 'app', screen: 'monitor', brokerStep: 'select', id: 'a' })
    expect(m.monitorId).toBe('a')
    expect(routeOf({ ...s, screen: 'audit' }).id).toBeNull()
  })

  it('writes a disconnect into the session, and a connection otherwise', () => {
    expect(sessionOf(state())).toEqual({
      name: expect.any(String), email: expect.any(String), broker: 'Upstox', connectionLost: false, connectedAt: NOW - 60_000,
    })
    expect(sessionOf({ ...state(), connLost: true })).toMatchObject({ broker: null, connectionLost: true, connectedAt: null })
  })

  it('classifies ledger entries for the Decision column', () => {
    expect(decisionOf('fill')).toBe('Executed')
    expect(decisionOf('gap_exit')).toBe('Executed')
    expect(decisionOf('rejection')).toBe('Rejected')
    expect(decisionOf('signal')).toBe('Logged')
    expect(decisionOf('pause')).toBe('Logged')
  })
})

describe('propsFromUrl', () => {
  it('reads the display flags', () => {
    expect(propsFromUrl('?empty=1&offline=true&ghost=0&pills=false', false)).toEqual({
      emptyState: true, connectionLost: true, ghostDecor: false, showPills: false,
    })
    expect(propsFromUrl('', true)).toEqual({})
  })

  it('accepts only known ?stage= values, and only in development', () => {
    expect(propsFromUrl('?stage=broker', true).startStage).toBe('broker')
    expect(propsFromUrl('?stage=admin', true).startStage).toBeUndefined()
    expect(propsFromUrl('?stage=login', false).startStage).toBeUndefined()
  })
})

describe('shared formatting and constants', () => {
  it('formats money and values one way', () => {
    expect(signedRupees(-1234.5)).toBe('−₹1,234.5')
    expect(signedRupees(250000)).toBe('₹2,50,000')
    expect(fmtValue(2850, 'price')).toBe('₹2,850.00')
    expect(fmtValue(2850, 'price', true)).toBe('₹2,850')
    expect(fmtValue(30.256, 'oscillator')).toBe('30.26')
    expect(fmtValue(NaN, null)).toBe('—')
  })

  it('formats IST dates with the year', () => {
    expect(istDate(NOW)).toBe('14 Sep 2026')
    expect(istClock(NOW)).toBe('11:30:00')
  })

  it('has one IST offset and one timeframe table', () => {
    expect(IST_OFFSET_MS).toBe(330 * 60_000)
    expect(DAY_MS).toBe(86_400_000)
    expect(TIMEFRAME_MINUTES).toEqual({ '1m': 1, '5m': 5, '15m': 15, '1h': 60, '1D': 0 })
  })
})
