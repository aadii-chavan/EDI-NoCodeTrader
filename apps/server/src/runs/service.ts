/**
 * Queues API paper runs and executes them one at a time (so concurrent
 * requests share Dhan's rate limits politely), recording each step in the
 * RunStore: queued -> running -> complete | failed.
 */
import { specHash } from '@nct/core'
import type { StrategySpec } from '@nct/core'
import type { RealPaperResult } from '../paperRun'
import { newRunId } from './store'
import type { RunRecord, RunStore } from './store'

export type Execute = (spec: StrategySpec, now: number) => Promise<RealPaperResult>

export class RunService {
  private tail: Promise<void> = Promise.resolve()
  private readonly store: RunStore
  private readonly execute: Execute
  private readonly now: () => number
  private readonly redact: (s: string) => string
  private readonly log: (m: string) => void

  constructor(o: { store: RunStore; execute: Execute; now?: () => number; redact?: (s: string) => string; log?: (m: string) => void }) {
    this.store = o.store
    this.execute = o.execute
    this.now = o.now ?? Date.now
    this.redact = o.redact ?? (s => s)
    this.log = o.log ?? (() => undefined)
  }

  /** Runs left queued or running by a previous process can't finish: mark them failed. */
  async recover(): Promise<number> {
    let n = 0
    for (const r of await this.store.list()) {
      if (r.status === 'queued' || r.status === 'running') {
        await this.store.put({ ...r, status: 'failed', finishedAt: this.now(), error: 'The server stopped before this run finished.' })
        n++
      }
    }
    return n
  }

  /** Records a queued run and schedules it. Resolves with the id once the record is stored. */
  async submit(spec: StrategySpec): Promise<string> {
    const record: RunRecord = {
      id: newRunId(), status: 'queued', createdAt: this.now(), startedAt: null, finishedAt: null,
      specHash: specHash(spec), spec, result: null, error: null,
    }
    await this.store.put(record)
    this.tail = this.tail.then(() => this.process(record))
    return record.id
  }

  /** Resolves when every run submitted so far has finished (for tests and shutdown). */
  idle(): Promise<void> {
    return this.tail
  }

  private async process(queued: RunRecord): Promise<void> {
    let record: RunRecord = { ...queued, status: 'running', startedAt: this.now() }
    try {
      await this.store.put(record)
      const r = await this.execute(record.spec, record.startedAt!)
      record = {
        ...record, status: 'complete', finishedAt: this.now(),
        result: {
          runStatus: r.run.status, window: r.window, report: r.report, lastClose: r.lastClose,
          trades: r.run.trades.length, events: r.run.events.length,
        },
      }
    } catch (e) {
      const message = this.redact(String((e as Error)?.message ?? e))
      this.log(`[runs] ${record.id} failed: ${message}`)
      record = { ...record, status: 'failed', finishedAt: this.now(), error: message }
    }
    try {
      await this.store.put(record)
    } catch (e) {
      this.log(`[runs] could not save ${record.id}: ${this.redact(String((e as Error)?.message ?? e))}`)
    }
  }
}
