import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultSpec, specHash } from '@nct/core'
import { RunService } from './service'
import { JsonFileRunStore, MemoryRunStore, newRunId } from './store'
import type { RunRecord, RunStore } from './store'

const record = (over: Partial<RunRecord> = {}): RunRecord => {
  const spec = defaultSpec()
  return {
    id: newRunId(), status: 'queued', createdAt: 1, startedAt: null, finishedAt: null,
    specHash: specHash(spec), spec, result: null, error: null, ...over,
  }
}

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nct-runs-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe.each([
  ['JsonFileRunStore', () => new JsonFileRunStore(dir)],
  ['MemoryRunStore', () => new MemoryRunStore()],
] as [string, () => RunStore][])('%s', (_name, make) => {
  it('stores, replaces and lists records', async () => {
    const s = make()
    const a = record({ createdAt: 2 })
    const b = record({ createdAt: 1 })
    await s.put(a)
    await s.put(b)
    await s.put({ ...a, status: 'complete' })
    expect(await s.get(a.id)).toEqual({ ...a, status: 'complete' })
    expect((await s.list()).map(r => r.id)).toEqual([b.id, a.id])
    expect(await s.get(newRunId())).toBeNull()
  })

  it('returns copies, not live references', async () => {
    const s = make()
    const a = record()
    await s.put(a)
    const got = (await s.get(a.id))!
    got.status = 'failed'
    expect((await s.get(a.id))!.status).toBe('queued')
  })
})

describe('JsonFileRunStore files', () => {
  it('writes atomically: no temp files left, one JSON file per run', async () => {
    const s = new JsonFileRunStore(dir)
    const recs = Array.from({ length: 5 }, () => record())
    await Promise.all(recs.flatMap(r => [s.put(r), s.put({ ...r, status: 'running' })]))
    const files = await readdir(s.dir)
    expect(files.sort()).toEqual(recs.map(r => `${r.id}.json`).sort())
    for (const r of recs) expect((await s.get(r.id))?.status).toMatch(/queued|running/)
  })

  it('refuses ids that are not UUIDs, so paths cannot escape the folder', async () => {
    const s = new JsonFileRunStore(dir)
    expect(await s.get('../../etc/passwd')).toBeNull()
    expect(await s.get('')).toBeNull()
    await expect(s.put(record({ id: '../evil' }))).rejects.toThrow(/Invalid run id/)
  })

  it('ignores stray files when listing', async () => {
    const s = new JsonFileRunStore(dir)
    await s.put(record())
    await writeFile(path.join(s.dir, 'notes.txt'), 'x')
    await writeFile(path.join(s.dir, 'abc.json'), '{}')
    expect(await s.list()).toHaveLength(1)
  })
})

describe('RunService', () => {
  it('runs one at a time, records failures (redacted), and recovers unfinished runs', async () => {
    const store = new MemoryRunStore()
    let active = 0
    let maxActive = 0
    const svc = new RunService({
      store,
      redact: s => s.replace('SECRET', '***'),
      execute: async spec => {
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise(r => setTimeout(r, 5))
        active--
        if (spec.action.symbol === 'WIPRO') throw new Error('token SECRET expired')
        throw new Error('stop here')
      },
    })
    const a = await svc.submit(defaultSpec('WIPRO', 500))
    const b = await svc.submit(defaultSpec('TCS', 4000))
    expect((await store.get(a))?.status).toMatch(/queued|running/)
    await svc.idle()
    expect(maxActive).toBe(1)
    expect(await store.get(a)).toMatchObject({ status: 'failed', error: 'token *** expired' })
    expect((await store.get(b))?.status).toBe('failed')

    const stale = record({ status: 'running' })
    await store.put(stale)
    expect(await svc.recover()).toBe(1)
    expect((await store.get(stale.id))?.status).toBe('failed')
  })
})
