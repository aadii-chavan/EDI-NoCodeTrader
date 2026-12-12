/**
 * DEMO_CLEAN_UI (recording mode) hides the demo banner and the floating badge,
 * and nothing else: the header pill, the run card's SIMULATED tag and the
 * account heading still say "simulated". Rendered to HTML (react-dom/server).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Api, LiveRun, ModeInfo } from '../server/api'
import { demoChrome, isDemoPanelKey } from '../server/mode'
import type { ServerStatus } from '../server/mode'
import type { ServerLink } from '../server/useServer'
import { DemoBanner } from './DemoBanner'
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

describe('DEMO_CLEAN_UI off (default): nothing changes', () => {
  for (const flag of [undefined, false]) {
    it(`cleanUi ${String(flag)}: the banner (sentence, speed buttons, kill switch) and the floating badge render`, () => {
      const s = statusOf(flag)
      const banner = renderToStaticMarkup(<DemoBanner server={linkOf(s)} />)
      expect(banner).toContain('DEMO / SIMULATED')
      expect(banner).toContain(SENTENCE)
      expect(banner).toContain('120x')
      expect(banner).toContain('Kill switch')
      const badge = renderToStaticMarkup(<ModeBadge status={s} />)
      expect(badge).toContain('DEMO · SIMULATED')
      expect(badge.replace(/<!-- -->/g, '')).toContain('orders → SIMULATED BROKER')
    })
  }
})

describe('DEMO_CLEAN_UI on: recording mode', () => {
  const s = statusOf(true)
  it('hides the whole banner and the floating badge', () => {
    expect(renderToStaticMarkup(<DemoBanner server={linkOf(s)} />)).toBe('')
    expect(renderToStaticMarkup(<ModeBadge status={s} />)).toBe('')
    expect(demoChrome(s)).toEqual({ banner: false, floatingBadge: false, hotkeyPanel: true })
  })

  it('keeps the speed and kill-switch controls in the D panel (closed by default), without the long sentence', () => {
    const open = renderToStaticMarkup(<DemoBanner server={linkOf(s)} panelOpen />)
    expect(open).toContain('Demo controls')
    expect(open).toContain('120x')
    expect(open).toContain('Kill switch')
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

describe('always drawn, clean or not', () => {
  for (const flag of [undefined, false, true]) {
    it(`cleanUi ${String(flag)}: the header pill says SIMULATED BROKER · DEMO and the run card is tagged SIMULATED`, () => {
      const pill = renderToStaticMarkup(<BrokerPill status={statusOf(flag)} />)
      expect(pill).toContain('Simulated broker · DEMO')
      expect(pill).toContain('No real broker is connected')
      const head = renderToStaticMarkup(<LiveHeroHead run={run} />)
      expect(head).toContain('SIMULATED')
      expect(head).toContain('DEMO: orders → the simulated broker')
    })
  }
})

describe('not a demo server: no demo chrome', () => {
  it('a real server or none: no banner, the usual floating badge', () => {
    const off: ServerStatus = { state: 'offline', checkedAt: 0, message: 'x' } as ServerStatus
    expect(demoChrome(off)).toEqual({ banner: false, floatingBadge: true, hotkeyPanel: false })
    expect(renderToStaticMarkup(<DemoBanner server={linkOf(off)} />)).toBe('')
    expect(renderToStaticMarkup(<ModeBadge status={off} />)).toContain('SIMULATED')
  })
})
