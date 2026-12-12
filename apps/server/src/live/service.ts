/**
 * Live runs: one active at a time, started by POST /live-runs, persisted on
 * every transition under <cacheDir>/live-runs (JsonDir: atomic writes).
 *
 * Safety:
 *   - Real sends only when DRY_RUN=false and the start request carries
 *     confirm="PLACE_REAL_ORDER" (to DHAN_ENV: sandbox or live). Otherwise
 *     the run is DRY: nothing is sent and fills are simulated.
 *   - BUY, quantity 1, a valid spec on listed stocks, at least one exit %.
 *   - entryMode "condition": the run is ARMED and enters only when the
 *     strategy's conditions match on real completed bars (live/armed.ts).
 *     entryMode "immediate": the entry at once (an explicit test choice).
 *   - On start-up, recover() marks any run that was in progress as
 *     needs_attention and sends nothing.
 */
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { INSTRUMENTS, errorsOf, istDayStart, specHash, validateSpec } from '@nct/core'
import type { DhanEnv } from '../config'
import { JsonDir } from '../jsonDir'
import { realSendAllowed } from '../orders/guards'
import { prepareSpec } from '../specInput'
import { LiveRunner } from './runner'
import type { RunnerDeps } from './runner'
import { isActive, runLabel } from './types'
import type { LiveRun } from './types'

export const LIVE_RUN_ID = /^lr[0-9a-z]{8,20}$/

export interface LiveRunStore {
  get(id: string): Promise<LiveRun | null>
  put(run: LiveRun): Promise<void>
  list(): Promise<LiveRun[]>
}

export class JsonFileLiveRunStore implements LiveRunStore {
  private readonly files: JsonDir<LiveRun>
  constructor(cacheDir: string) {
    this.files = new JsonDir(path.join(cacheDir, 'live-runs'), LIVE_RUN_ID)
  }
  get(id: string) {
    return this.files.get(id)
  }
  put(run: LiveRun) {
    return this.files.put(run.id, run)
  }
  list() {
    return this.files.list()
  }
}

export class MemoryLiveRunStore implements LiveRunStore {
  private readonly m = new Map<string, LiveRun>()
  async get(id: string) {
    const r = this.m.get(id)
    return r ? structuredClone(r) : null
  }
  async put(run: LiveRun) {
    this.m.set(run.id, structuredClone(run))
  }
  async list() {
    return [...this.m.values()].map(r => structuredClone(r))
  }
}

/** Runs `fn` after `ms` (setTimeout in the server; a fake in tests). */
export type Schedule = (fn: () => Promise<void>, ms: number) => void

export type StartResult =
  | { kind: 'invalid'; errors: string[] }
  | { kind: 'conflict'; id: string; reason: 'active' | 'needs_attention'; message: string }
  | { kind: 'started'; id: string; run: LiveRun }

export type AckResult =
  | { kind: 'not_found' }
  | { kind: 'invalid_state'; run: LiveRun }
  | { kind: 'acknowledged'; run: LiveRun }

export class LiveRunService {
  private active: LiveRunner | null = null
  private readonly o: {
    store: LiveRunStore
    config: { env: DhanEnv; dryRun: boolean; demo?: boolean }
    deps: Omit<RunnerDeps, 'save'>
    schedule?: Schedule
    redact?: (s: string) => string
  }

  constructor(o: LiveRunService['o']) {
    this.o = o
  }

  private get log() {
    const redact = this.o.redact ?? ((s: string) => s)
    return (m: string) => this.o.deps.log(redact(m))
  }

  private save = async (run: LiveRun) => {
    const redact = this.o.redact
    await this.o.store.put(redact ? (JSON.parse(redact(JSON.stringify(run))) as LiveRun) : run)
  }

  /**
   * After a restart: any run that was entering, holding or exiting is marked
   * needs_attention, with what it was doing. Nothing is sent.
   */
  async recover(): Promise<LiveRun[]> {
    const out: LiveRun[] = []
    for (const r of await this.o.store.list()) {
      if (!isActive(r.status)) continue
      const open = [r.entry, ...r.exits].filter(x => x && x.fillPrice === null && !['REJECTED', 'CANCELLED', 'EXPIRED', 'NOT_FILLED', 'DRY_RUN_CANCELLED'].includes(x.status))
      const doing = `${r.status}, position ${r.position.qty} × ${r.symbol}${r.position.entryPrice !== null ? ` bought at ₹${r.position.entryPrice}` : ''}`
        + `${open.length ? `, open order ${open.map(x => `${x!.correlationId} (${x!.side} @ ₹${x!.limit}, ${x!.status})`).join(', ')}` : ''}`
      const message = `The server restarted while this run was ${doing}. Nothing was sent automatically. Check the position and any open order in the Dhan app.`
      const now = this.o.deps.now()
      const next: LiveRun = { ...r, status: 'needs_attention', message, updatedAt: now, history: [...r.history, { at: now, event: 'server restart: needs attention' }] }
      await this.save(next)
      this.log(`[live] ${r.id} needs_attention after restart: was ${doing}`)
      out.push(next)
    }
    return out
  }

  async start(body: unknown): Promise<StartResult> {
    const b = (typeof body === 'object' && body !== null ? body : {}) as { spec?: unknown; confirm?: unknown }
    const prepared = prepareSpec(b.spec)
    if ('message' in prepared) return { kind: 'invalid', errors: [prepared.message] }
    const spec = prepared.spec
    const errors = errorsOf(validateSpec(spec, INSTRUMENTS)).map(i => `${i.path}: ${i.message}`)
    if (spec.action.side !== 'BUY') errors.push('action.side: live runs only buy (no short selling).')
    const exitSet = (p: number | null) => typeof p === 'number' && p > 0
    if (!exitSet(spec.exits.takeProfitPct) && !exitSet(spec.exits.stopLossPct)) {
      errors.push('exits: a live run needs a take profit or a stop loss percentage.')
    }
    if (b.confirm !== undefined && typeof b.confirm !== 'string') errors.push('confirm must be a string.')
    if (errors.length) return { kind: 'invalid', errors }
    const blocked = await this.blocker()
    if (blocked) return blocked

    const gate = realSendAllowed(this.o.config, (b.confirm as string | undefined) ?? null)
    const mode = gate.allowed ? 'REAL' : 'DRY'
    const now = this.o.deps.now()
    const id = `lr${now.toString(36)}${randomBytes(3).toString('hex')}`.slice(0, 22)
    const armed = spec.entryMode === 'condition'
    const run: LiveRun = {
      id, createdAt: now, updatedAt: now, spec, specHash: specHash(spec), symbol: spec.action.symbol,
      target: gate.target, mode, label: runLabel(gate.target, mode), status: armed ? 'armed' : 'entering',
      message: mode === 'DRY' ? `Dry run (${gate.reasons.join('; ')}): nothing is sent; fills are simulated at the last price.` : null,
      position: { qty: 0, entryPrice: null, entryAt: null }, targetPrice: null, stopPrice: null, lastPrice: null, lastPriceAt: null,
      entry: null, exits: [], exitReason: null, exitPrice: null, stopRequested: false,
      history: [{
        at: now,
        event: `started: ${mode} to ${gate.target.toUpperCase()} (${runLabel(gate.target, mode)}); ${armed ? `armed: enters when ${spec.conditions.length === 1 ? 'the condition matches' : `the conditions (${spec.join}) match`}` : 'immediate entry (test)'}`,
      }],
      entryMode: armed ? 'condition' : 'immediate',
      ...(armed ? { armedDay: istDayStart(now), nextCheckAt: null, seenEventBars: [], checks: [] } : null),
    }
    await this.save(run)
    const runner = new LiveRunner(run, { ...this.o.deps, log: this.log, save: this.save })
    this.active = runner
    // Immediate: the entry is placed now, so the response already shows whether it was blocked. Armed: the first check is scheduled.
    const delay = await runner.step()
    this.continue(runner, delay)
    return { kind: 'started', id, run: runner.state }
  }

  /**
   * Why a new run can't start, or null: a run active here, a run the store
   * shows in progress (another process, or one not yet recovered), or a run
   * left in needs_attention that nobody has acknowledged.
   */
  private async blocker(): Promise<Extract<StartResult, { kind: 'conflict' }> | null> {
    if (this.active?.active) {
      const id = this.active.state.id
      return { kind: 'conflict', id, reason: 'active', message: `Live run ${id} is active.` }
    }
    const runs = (await this.o.store.list()).sort((a, b) => a.createdAt - b.createdAt)
    const inProgress = runs.find(r => isActive(r.status))
    if (inProgress) {
      return {
        kind: 'conflict', id: inProgress.id, reason: 'active',
        message: `Live run ${inProgress.id} is ${inProgress.status} in the run store but not in this process: another process may be running it. If none is, restart the server once so it is marked needs_attention.`,
      }
    }
    const attention = runs.find(r => r.status === 'needs_attention')
    if (attention) {
      return {
        kind: 'conflict', id: attention.id, reason: 'needs_attention',
        message: `Live run ${attention.id} needs attention: ${attention.message ?? ''} Check the Dhan app, then acknowledge it with POST /live-runs/${attention.id}/ack before starting another run.`,
      }
    }
    return null
  }

  /** Clears needs_attention after a person has checked the Dhan app. Only valid for a run in that state. */
  async ack(id: string, note?: string): Promise<AckResult> {
    if (this.active?.active && this.active.state.id === id) return { kind: 'invalid_state', run: this.active.state }
    const run = await this.o.store.get(id)
    if (!run) return { kind: 'not_found' }
    if (run.status !== 'needs_attention') return { kind: 'invalid_state', run }
    const now = this.o.deps.now()
    const event = `acknowledged${note ? `: ${note.slice(0, 500)}` : ''} (was needs_attention: ${run.message ?? ''})`
    const next: LiveRun = { ...run, status: 'acknowledged', updatedAt: now, history: [...run.history, { at: now, event }] }
    await this.save(next)
    this.log(`[live] ${id} acknowledged`)
    return { kind: 'acknowledged', run: next }
  }

  private continue(runner: LiveRunner, delay: number | null) {
    if (delay === null) return
    const schedule: Schedule = this.o.schedule ?? ((fn, ms) => void setTimeout(() => void fn(), ms))
    schedule(() => runner.step().then(d => this.continue(runner, d)), delay)
  }

  async get(id: string): Promise<LiveRun | null> {
    if (this.active?.active && this.active.state.id === id) return this.active.state
    return this.o.store.get(id)
  }

  /** null when unknown; the run's state otherwise (a finished run is returned unchanged). */
  async stop(id: string): Promise<LiveRun | null> {
    if (this.active?.active && this.active.state.id === id) return this.active.requestStop()
    return this.o.store.get(id)
  }
}
