/**
 * There is no demo banner. In DEMO_MODE the floating badge is a button that
 * opens the replay controls; DEMO_CLEAN_UI (recording mode) hides the badge
 * too, and nothing else: the header pill, the run card's SIMULATED tag and the
 * account heading still say "simulated". Rendered to HTML (react-dom/server).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Api, LiveRun, ModeInfo } from '../server/api'
import { demoChrome, isDemoPanelKey } from '../server/mode'
import type { ServerStatus } from '../server/mode'
import type { ServerLink } from '../server/useServer'
import { DemoMenu } from './DemoMenu'
import { LiveHeroHead } from './LiveHero'
import { ModeBadge } from './ModeBadge'
import { BrokerPill } from './ServerStatus'

const NOW = Date.parse('2026-12-01T10:00:00+05:30')
const modeOf = (cleanUi?: boolean): ModeInfo => ({
  env: 'sandbox', dryRun: false, label: 'SIMULATED',
  orders: { target: 'demo', url: 'sim://simulated-broker (in-process, no network)', credentials: 'none', realSends: 'to the simulated broker only' },
  demo: {
    on: true, ...(cleanUi === undefined ? {} : { cleanUi }), seed: 'nct-demo-1', date: '2026-12-01', killSwitch: false,
    broker: 'SimulatedBroker', marketData: 'SimulatedMarketData', symbols: [],
    clock: { now: NOW, speed: 60, paused: false, dateKey: '2026-12-01', startDay: 0, mode: 'realtime' },
  },
})
const statusOf = (cleanUi?: boolean): ServerStatus => ({ state: 'online', mode: modeOf(cleanUi), checkedAt: 0 })
const linkOf = (status: ServerStatus): ServerLink => ({
  api: {} as Api, status, refresh: () => {}, now: () => NOW,
  demo: status.state === 'online' ? status.mode.demo ?? null : null,
})
const run: LiveRun = {
  id: 'lr1', createdAt: NOW, updatedAt: NOW, symbol: 'WIPRO', target: 'demo', mode: 'REAL', label: 'SIMULATED', status: 'holding',
  message: null, position: { qty: 1, entryPrice: 195, entryAt: NOW }, targetPrice: 196, stopPrice: 194, lastPrice: 195.1, lastPriceAt: NOW,
  entry: null, exits: [], exitReason: null, exitPrice: null, stopRequested: false, history: [],
}
const SENTENCE = 'Offline demo: seeded market data (seed nct-demo-1) and a simulated broker. No broker is connected; no real order can be sent.'

describe('DEMO_MODE (clean UI off): no banner; the badge is the button for the controls', () => {
  for (const flag of [undefined, false]) {
    it(`cleanUi ${String(flag)}: the badge is a dot-only button; no banner sentence anywhere; the controls open from it`, () => {
      const s = statusOf(flag)
      const closed = renderToStaticMarkup(<DemoMenu server={linkOf(s)} />).replace(/<!-- -->/g, '')
      expect(closed).toMatch(/^<button/)
      expect(closed).toContain('aria-expanded="false"')
      // No visible words, just the dot; the accessible name still describes it.
      expect(closed.replace(/<[^>]*>/g, '')).toBe('')
      expect(closed).toContain('Opens the demo controls')
      expect(closed).not.toContain(SENTENCE)
      expect(closed).not.toContain('120x')
      const open = renderToStaticMarkup(<DemoMenu server={linkOf(s)} initiallyOpen />)
      expect(open).toContain('aria-expanded="true"')
      expect(open).toContain('Demo controls')
      for (const x of ['1x', '30x', '60x', '120x', '300x', 'Kill switch', '2026-12-01']) expect(open).toContain(x)
      expect(open).not.toContain(SENTENCE)
      expect(demoChrome(s)).toEqual({ floatingBadge: true, controls: 'badge' })
    })
  }
})

describe('DEMO_CLEAN_UI on: recording mode', () => {
  const s = statusOf(true)
  it('hides the floating badge too', () => {
    expect(renderToStaticMarkup(<DemoMenu server={linkOf(s)} />)).toBe('')
    expect(renderToStaticMarkup(<ModeBadge status={s} />)).toBe('')
    expect(demoChrome(s)).toEqual({ floatingBadge: false, controls: 'corner' })
  })

  it('keeps the speed and kill-switch controls behind D (closed by default), without the long sentence', () => {
    const open = renderToStaticMarkup(<DemoMenu server={linkOf(s)} initiallyOpen />)
    expect(open).toContain('Demo controls')
    expect(open).toContain('120x')
    expect(open).toContain('Kill switch')
    expect(open).not.toContain('<button type="button" aria-expanded')
    expect(open).not.toContain(SENTENCE)
  })

  it('D toggles the panel; not with a modifier, and not while typing in a field', () => {
    expect(isDemoPanelKey({ key: 'd' })).toBe(true)
    expect(isDemoPanelKey({ key: 'D' })).toBe(true)
    expect(isDemoPanelKey({ key: 'd', metaKey: true })).toBe(false)
    expect(isDemoPanelKey({ key: 'd', ctrlKey: true })).toBe(false)
    expect(isDemoPanelKey({ key: 'e' })).toBe(false)
    expect(isDemoPanelKey({ key: 'd', target: { tagName: 'input' } as unknown as EventTarget })).toBe(false)
    expect(isDemoPanelKey({ key: 'd', target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget })).toBe(false)
  })
})

describe('demo mode, clean or not', () => {
  for (const flag of [undefined, false, true]) {
    it(`cleanUi ${String(flag)}: no header broker pill and no status / mode chips on a demo run card`, () => {
      expect(renderToStaticMarkup(<BrokerPill status={statusOf(flag)} />)).toBe('')
      const head = renderToStaticMarkup(<LiveHeroHead run={{ ...run, status: 'no_signal' }} />)
      expect(head).toContain('WIPRO')
      expect(head).not.toMatch(/SIMULATED|NO SIGNAL/i)
    })
  }
})

describe('not a demo server: no demo chrome', () => {
  it('a real run card keeps its status and mode chips', () => {
    const head = renderToStaticMarkup(<LiveHeroHead run={{ ...run, target: 'sandbox', label: 'LIVE DATA', mode: 'DRY' }} />)
    expect(head).toContain('DRY')
  })

  it('a real server or none: no banner, the usual floating badge', () => {
    const off: ServerStatus = { state: 'offline', checkedAt: 0, message: 'x' } as ServerStatus
    expect(demoChrome(off)).toEqual({ floatingBadge: true, controls: null })
    expect(renderToStaticMarkup(<DemoMenu server={linkOf(off)} />)).toBe('')
    const badge = renderToStaticMarkup(<ModeBadge status={off} />)
    expect(badge).toContain('SIMULATED')
    expect(badge).toMatch(/^<div role="status"/)
  })
})
