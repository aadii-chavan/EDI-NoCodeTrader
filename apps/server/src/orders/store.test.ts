import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonFileOrderStore } from './store'
import type { OrderRecord } from './store'

const rec = (id: string): OrderRecord => ({
  id, intent: { side: 'BUY', symbol: 'WIPRO', quantity: 1, orderType: 'LIMIT', price: 480, product: 'INTRADAY', validity: 'DAY', correlationId: id },
  target: 'sandbox', securityId: 3787, outcome: 'dry_run', status: 'DRY_RUN', brokerOrderId: null, fill: null, reasons: [], lastPrice: 500, wouldSend: null,
  error: null, createdAt: 1, updatedAt: 1, history: [],
})

let dir = ''
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'nct-orders-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('JsonFileOrderStore', () => {
  it('keeps one file per correlationId, case-insensitively', async () => {
    const s = new JsonFileOrderStore(dir)
    await s.put(rec('Abc-1'))
    expect((await s.get('abc-1'))?.id).toBe('Abc-1')
    expect((await s.get('ABC-1'))?.id).toBe('Abc-1')
    expect(await readdir(s.dir)).toEqual(['abc-1.json'])
  })

  it('refuses ids outside the correlationId alphabet', async () => {
    const s = new JsonFileOrderStore(dir)
    expect(await s.get('../runs/x')).toBeNull()
    await expect(s.put(rec('../x'))).rejects.toThrow(/Invalid record key/)
  })
})
