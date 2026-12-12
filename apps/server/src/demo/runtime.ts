/**
 * The offline demo, wired: the product's own OrderManager, LiveRunService,
 * AccountService and RunService, over the replay clock, SimulatedMarketData
 * and SimulatedBroker instead of Dhan. This is the only place a
 * SimulatedBroker is created, and (as with DhanBroker) only OrderManager
 * receives it to place, poll or cancel; AccountService reads its account.
 *
 * Settings (environment; see .env.demo):
 *   DEMO_SEED   the market data seed (default nct-demo-1)
 *   DEMO_DATE   the first replayed trading day, YYYY-MM-DD (default 2026-12-01)
 *   DEMO_SPEED  replay speed, market ms per wall ms (default 60)
 *   DEMO_DIR    where demo state lives (default apps/server/.cache/demo)
 *
 * State under DEMO_DIR: live-runs/, orders/, runs/, broker.json,
 * ledger.json, clock.json, strategies.json and the kill-switch file KILL.
 * reset() wipes it and starts again from the same seed and date.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  MIN_PAPER_DAYS, buildReport, createPaperRun, istParts, specHash, stepPaperRun,
} from '@nct/core'
import type { Strategy } from '@nct/core'
import { AccountService } from '../account/service'
import type { AccountKind } from '../account/service'
import type { DhanEquity } from '../dhan/instruments'
import { createLiveRunService } from '../live/wiring'
import type { LiveRunService, Schedule } from '../live/service'
import { JsonFileLiveRunStore } from '../live/service'
import { lastPrice } from '../market'
import { OrderManager } from '../orders/manager'
import { JsonFileOrderStore } from '../orders/store'
import { lastCompletedSessions } from '../paperRun'
import { RunService } from '../runs/service'
import { JsonFileRunStore } from '../runs/store'
import { SimulatedBroker } from './broker'
import { ReplayClock, parseDemoDate } from './clock'
import { LedgeredLiveRunStore, LedgeredOrderStore, ServerLedger } from './ledger'
import { DEFAULT_SEED, DEMO_TICK, SimulatedMarketData } from './marketData'
import { DEMO_STRATEGIES } from './strategies'
import { StrategyStatsService } from './strategyStats'
import type { StrategyStats } from './strategyStats'

export const DEFAULT_DEMO_DATE = '2026-12-01'
/** What reset wipes under DEMO_DIR (the api-token file is kept). */
export const DEMO_STATE = ['live-runs', 'orders', 'runs', 'broker.json', 'ledger.json', 'clock.json', 'strategies.json', 'KILL'] as const
export const DEFAULT_DEMO_SPEED = 60

/**
 * cleanUi (DEMO_CLEAN_UI): the web app hides the demo banner and the floating
 * badge for recording. UI only: DEMO_MODE, the fail-closed rule and the
 * small "simulated" labels are unchanged.
 */
export type DemoSettings = { seed: string; date: string; speed: number; dir: string; cleanUi?: boolean }

/** DEMO_CLEAN_UI: off unless set to true, 1, yes or on (any case). */
export const cleanUiOn = (env: Record<string, string | undefined>): boolean => /^(true|1|yes|on)$/i.test(env.DEMO_CLEAN_UI?.trim() ?? '')

type Env = Record<string, string | undefined>

export function demoSettings(env: Env, dir: string): DemoSettings {
  const speed = env.DEMO_SPEED?.trim() ? Number(env.DEMO_SPEED) : DEFAULT_DEMO_SPEED
  if (!Number.isFinite(speed) || speed <= 0) throw new Error(`DEMO_SPEED must be a positive number, got "${env.DEMO_SPEED}".`)
  const date = env.DEMO_DATE?.trim() || DEFAULT_DEMO_DATE
  parseDemoDate(date)
  return { seed: env.DEMO_SEED?.trim() || DEFAULT_SEED, date, speed, dir, cleanUi: cleanUiOn(env) }
}

/** Everything one demo "world" holds; rebuilt on reset. */
type World = {
  gen: number
  clock: ReplayClock
  market: SimulatedMarketData
  broker: SimulatedBroker
  ledger: ServerLedger
  orders: OrderManager
  live: LiveRunService
  account: AccountService
  runs: RunService
  runStore: JsonFileRunStore
  liveStore: LedgeredLiveRunStore
  stats: StrategyStatsService
}

export type DemoRuntimeOptions = {
  settings: DemoSettings
  log: (m: string) => void
  redact?: (s: string) => string
  /** 'manual' for tests (the clock moves only when told). */
  clockMode?: 'realtime' | 'manual'
  wallNow?: () => number
  /** Read by the kill switch (NCT_KILL=1 still works); default process.env. */
  env?: Env
}

export class DemoRuntime {
  readonly settings: DemoSettings
  private readonly o: DemoRuntimeOptions
  private w!: World
  private gen = 0
  private clockTimer: ReturnType<typeof setInterval> | null = null

  private constructor(o: DemoRuntimeOptions) {
    this.o = o
    this.settings = o.settings
  }

  /** Builds the demo world (resuming saved state) and runs the product's restart handling. */
  static async create(o: DemoRuntimeOptions): Promise<DemoRuntime> {
    const rt = new DemoRuntime(o)
    rt.w = rt.build()
    await rt.recover()
    return rt
  }

  private file(name: string) {
    return path.join(this.settings.dir, name)
  }

  get killFile(): string {
    return this.file('KILL')
  }

  private build(): World {
    const s = this.settings
    mkdirSync(s.dir, { recursive: true })
    const gen = ++this.gen
    const startDay = parseDemoDate(s.date)
    const saved = this.savedClock()
    const clock = new ReplayClock({ startDay, speed: saved?.speed ?? s.speed, startAt: saved?.now, mode: this.o.clockMode, wallNow: this.o.wallNow })
    const market = new SimulatedMarketData({ seed: s.seed, startDay })
    const now = () => clock.now()
    const broker = new SimulatedBroker({ market, now, seed: s.seed, file: this.file('broker.json') })
    const ledger = new ServerLedger(this.file('ledger.json'))
    const redact = this.o.redact ?? ((x: string) => x)
    const config = { env: 'sandbox' as const, dryRun: false, demo: true, cacheDir: s.dir }
    const instrument = (symbol: string) => market.instrument(symbol)
    const orders = new OrderManager({
      broker, config, store: new LedgeredOrderStore(new JsonFileOrderStore(s.dir), ledger),
      resolve: async symbol => ({ securityId: instrument(symbol).securityId, tick: DEMO_TICK }),
      lastPrice: (symbol, t) => lastPrice(market, symbol, t),
      now, env: this.o.env ?? process.env, killFile: this.killFile, log: this.o.log, redact,
    })
    // Callbacks from a world that has since been reset are dropped.
    const schedule: Schedule = (fn, ms) => clock.schedule(() => (gen === this.gen ? fn() : undefined), ms)
    const liveStore = new LedgeredLiveRunStore(new JsonFileLiveRunStore(s.dir), ledger)
    const live = createLiveRunService({
      config, market, orders, log: this.o.log, redact, now, schedule,
      dhan: { resolve: async symbols => symbols.map(() => ({ tick: DEMO_TICK })) },
      store: liveStore,
    })
    const account = new AccountService({
      read: p => broker.accountRead(p), redact, cacheMs: 1_000, now,
      source: (k: AccountKind) => `Simulated broker (DEMO_MODE, offline): ${k}`,
    })
    const runStore = new JsonFileRunStore(s.dir)
    const runs = new RunService({
      store: runStore, log: this.o.log, redact, now,
      // A paper run on the simulated data: core's own runner over the same feed.
      execute: async (spec, t) => {
        const window = lastCompletedSessions(t, MIN_PAPER_DAYS)
        const { run } = stepPaperRun(createPaperRun(specHash(spec), window.start, { targetTradingDays: MIN_PAPER_DAYS }), spec, market, window.end)
        const bar = market.getBars(spec.action.symbol, '1D', 1, window.end)[0]
        return { run, report: buildReport(run), window, lastClose: bar ? { symbol: spec.action.symbol, price: bar.c, at: bar.t } : null }
      },
    })
    return { gen, clock, market, broker, ledger, orders, live, account, runs, runStore, liveStore, stats: new StrategyStatsService(market) }
  }

  /** The product's restart rule: runs left in progress become needs_attention; nothing is sent. */
  private async recover(): Promise<void> {
    const r = await this.w.live.recover()
    if (r.length) this.o.log(`[demo] ${r.length} live run(s) from the previous start marked needs_attention`)
    const n = await this.w.runs.recover()
    if (n) this.o.log(`[demo] ${n} unfinished paper run(s) marked failed`)
  }

  get clock() { return this.w.clock }
  get market() { return this.w.market }
  get broker() { return this.w.broker }
  get ledger() { return this.w.ledger }
  get orders() { return this.w.orders }
  get live() { return this.w.live }
  get account() { return this.w.account }
  get runs() { return this.w.runs }
  get runStore() { return this.w.runStore }

  /* ── the replay clock, saved so a restart resumes where it was ── */

  private savedClock(): { now: number; speed: number } | null {
    try {
      const v = JSON.parse(readFileSync(this.file('clock.json'), 'utf8')) as { now?: number; speed?: number; seed?: string; date?: string }
      if (v.seed !== this.settings.seed || v.date !== this.settings.date || typeof v.now !== 'number') return null
      return { now: v.now, speed: typeof v.speed === 'number' ? v.speed : this.settings.speed }
    } catch {
      return null
    }
  }

  saveClock(): void {
    writeFileSync(this.file('clock.json'), JSON.stringify({ now: this.w.clock.now(), speed: this.w.clock.speed, seed: this.settings.seed, date: this.settings.date }))
  }

  /** Saves the clock every 2 s (wall) until stop(). */
  startClockSaver(): void {
    this.clockTimer ??= setInterval(() => this.saveClock(), 2_000)
    this.clockTimer.unref?.()
  }

  stop(): void {
    if (this.clockTimer) clearInterval(this.clockTimer)
    this.clockTimer = null
    this.saveClock()
  }

  /** Every live run, newest first (the web app follows the newest; the showcase clears the way). */
  async liveRuns(): Promise<{ id: string; status: string; symbol: string; createdAt: number; updatedAt: number }[]> {
    return (await this.w.liveStore.list())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(r => ({ id: r.id, status: r.status, symbol: r.symbol, createdAt: r.createdAt, updatedAt: r.updatedAt }))
  }

  /* ── demo controls ── */

  killSwitchOn(): boolean {
    return existsSync(this.killFile)
  }

  /** Turns the kill switch file on or off. OrderManager and the runner read it on every check, as they read /etc/nct/KILL. */
  setKillSwitch(on: boolean): void {
    if (on) writeFileSync(this.killFile, `kill switch set by the demo at market time ${new Date(this.w.clock.now()).toISOString()}\n`)
    else rmSync(this.killFile, { force: true })
    this.o.log(`[demo] kill switch ${on ? 'ON' : 'off'} (${this.killFile})`)
  }

  /** The sample strategies for the web app to import: the saved set, or all of DEMO_STRATEGIES before any is saved. */
  strategies(): Strategy[] {
    try {
      const v = JSON.parse(readFileSync(this.file('strategies.json'), 'utf8')) as { strategies?: Strategy[] }
      return Array.isArray(v.strategies) ? v.strategies : [...DEMO_STRATEGIES]
    } catch {
      return [...DEMO_STRATEGIES]
    }
  }

  /** Card figures for the sample strategies: a backtest on the simulated data and today's price path. */
  strategyStats(): { at: number; sessions: number; strategies: StrategyStats[] } {
    const now = this.w.clock.now()
    const list = this.w.stats.all(this.strategies(), now)
    return { at: now, sessions: list[0]?.backtest.sessions ?? 0, strategies: list }
  }

  seedStrategies(): Strategy[] {
    writeFileSync(this.file('strategies.json'), JSON.stringify({ version: 1, strategies: DEMO_STRATEGIES }))
    return [...DEMO_STRATEGIES]
  }

  /**
   * Wipes every piece of demo state and starts again from the seed and date:
   * an empty ledger, the seeded broker account, the clock at 09:14 on DEMO_DATE.
   * Anything a run had scheduled is dropped.
   */
  async reset(): Promise<void> {
    const dir = this.settings.dir
    for (const n of DEMO_STATE) {
      rmSync(path.join(dir, n), { recursive: true, force: true })
    }
    this.w = this.build()
    this.o.log(`[demo] reset: seed ${this.settings.seed}, ${this.settings.date} from 09:14 IST at ${this.w.clock.speed}x`)
  }

  /** What GET /mode adds in demo mode. */
  info(): Record<string, unknown> {
    const c = this.w.clock.snapshot()
    return {
      on: true, cleanUi: this.settings.cleanUi === true, seed: this.settings.seed, date: this.settings.date, clock: { ...c, dateKey: istParts(c.now).dateKey },
      killSwitch: this.killSwitchOn(), broker: 'SimulatedBroker (in-process, no network)', marketData: 'SimulatedMarketData (seeded, offline)',
      symbols: this.w.market.instruments.map(i => ({ symbol: i.symbol, listed: i.listed })),
    }
  }

  /** The demo universe for GET /instruments/search (no instrument master download). */
  equities(): DhanEquity[] {
    return this.w.market.instruments.map(i => ({ securityId: i.securityId, tradingSymbol: i.symbol.replace(/\s+/g, ''), name: i.name, tick: DEMO_TICK }))
  }
}
