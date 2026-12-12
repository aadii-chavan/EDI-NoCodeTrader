/**
 * Demo-only routes, mounted on the API app only when DEMO_MODE is on (and
 * behind the same x-api-token check as every other route):
 *
 *   GET  /audit               the server ledger: {entries, status} (chain re-verified)
 *   GET  /demo/state          clock, seed, date, kill switch, symbols
 *   GET  /demo/live-runs      every live run (id, status), newest first
 *   POST /demo/clock          {speed?, paused?, next?: 'session'} (next: skip to 09:14 on the next trading day)
 *   POST /demo/kill           {on: boolean}   the kill-switch file under DEMO_DIR
 *   GET  /demo/strategies     the sample strategies (all of them until a set is saved)
 *   POST /demo/strategies     creates them
 *   GET  /demo/strategy-stats per sample strategy: a backtest on the simulated data, and today's price path
 *   POST /demo/account/funds  {available}     sets the simulated available balance
 *   POST /demo/reset          wipes demo state; same seed, same start
 *
 * None of these can place an order: orders still go only through
 * POST /orders and POST /live-runs, i.e. through OrderManager.
 */
import type { Hono } from 'hono'
import type { DemoRuntime } from './runtime'

export function mountDemoRoutes(app: Hono, rt: DemoRuntime): void {
  const body = async (c: { req: { text(): Promise<string> } }): Promise<Record<string, unknown> | null> => {
    const t = await c.req.text()
    if (!t.trim()) return {}
    try {
      const v = JSON.parse(t) as unknown
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  app.get('/audit', async c => c.json({ source: 'server ledger (DEMO_MODE: runs against the simulated broker)', ...(await rt.ledger.view()) }))

  app.get('/demo/state', c => c.json(rt.info()))

  app.get('/demo/live-runs', async c => c.json({ runs: await rt.liveRuns() }))

  app.post('/demo/clock', async c => {
    const b = await body(c)
    if (!b) return c.json({ error: 'invalid_json' }, 400)
    if (b.speed !== undefined) {
      if (typeof b.speed !== 'number' || !Number.isFinite(b.speed) || b.speed <= 0 || b.speed > 100_000) return c.json({ error: 'invalid_speed', message: 'speed: a number above 0, at most 100000.' }, 400)
      rt.clock.setSpeed(b.speed)
    }
    if (b.paused !== undefined) {
      if (typeof b.paused !== 'boolean') return c.json({ error: 'invalid_paused' }, 400)
      rt.clock.setPaused(b.paused)
    }
    if (b.next !== undefined) {
      if (b.next !== 'session') return c.json({ error: 'invalid_next', message: 'next: only "session" (09:14 IST on the next trading day).' }, 400)
      rt.clock.skipToNextSession()
    }
    rt.saveClock()
    return c.json(rt.info())
  })

  app.post('/demo/kill', async c => {
    const b = await body(c)
    if (!b || typeof b.on !== 'boolean') return c.json({ error: 'invalid_body', message: 'Send {"on": true} or {"on": false}.' }, 400)
    rt.setKillSwitch(b.on)
    return c.json({ killSwitch: rt.killSwitchOn(), file: rt.killFile })
  })

  app.get('/demo/strategies', c => c.json({ strategies: rt.strategies() }))
  app.post('/demo/strategies', c => c.json({ strategies: rt.seedStrategies() }, 201))
  app.get('/demo/strategy-stats', c => c.json(rt.strategyStats()))

  app.post('/demo/account/funds', async c => {
    const b = await body(c)
    if (!b || typeof b.available !== 'number' || !Number.isFinite(b.available) || b.available < 0) return c.json({ error: 'invalid_body', message: 'Send {"available": <rupees>}.' }, 400)
    rt.broker.setAvailableBalance(b.available)
    return c.json(await rt.account.get('funds'))
  })

  app.post('/demo/reset', async c => {
    await rt.reset()
    return c.json(rt.info())
  })
}
