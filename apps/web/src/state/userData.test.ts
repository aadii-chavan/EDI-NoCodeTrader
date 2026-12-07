import { describe, expect, it } from 'vitest'
import {
  INSTRUMENTS, SAMPLE_STRATEGIES, FixtureFeed, canActivate,
  reconcileStatus, transition, createStrategy, defaultSpec, parseStrategy, strategySentence, errorsOf, validateSpec,
} from '@nct/core'
import type { Strategy } from '@nct/core'
import { propsFromUrl } from './propsFromUrl'
import { startRoute } from './route'
import type { Route } from './route'
import {
  LEGACY_KEY, loadNotifReadAt, notifReadKey, saveNotifReadAt, STORE_VERSION, backupKey, ledgerKey, loadStrategies, moveUserData, removeUserData,
  saveStrategies, strategiesKey,
} from './strategyStore'
import { makeAlgoId, takenAlgoIds } from './usePaperRunner'
import { completeSeededDraft, completedPaperRun, isUntouchedSample, loadUserStrategies, reconcileAll, removeUntouchedSamples } from './userData'

const NOW = Date.parse('2026-09-17T12:00:00Z') // Thu 17:30 IST
const feed = new FixtureFeed(INSTRUMENTS)

const memStorage = () => {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}
const stored = (list: unknown[], version = STORE_VERSION) => JSON.stringify({ version, strategies: list })
const draft = (id = 's1'): Strategy => createStrategy({ id, now: 1 })
/** A strategy with a genuine completed paper run of its spec. */
const verified = (id = 'v1'): Strategy => {
  const s = draft(id)
  return { ...s, status: 'paper_complete', paper: completedPaperRun(s.spec, NOW, feed) }
}
const ctx = { now: NOW, instruments: INSTRUMENTS, newAlgoId: () => 'NCT-1111-AA', feed }

describe('per-user strategy store', () => {
  it('keeps each user separate, with case-insensitive emails', () => {
    const st = memStorage()
    saveStrategies('Ana@X.com', [draft('a')], st)
    saveStrategies('bo@x.com', [draft('b')], st)
    expect(st.m.has('nct.strategies:ana@x.com')).toBe(true)
    expect(loadStrategies(' ana@x.COM ', NOW, st).strategies.map(s => s.id)).toEqual(['a'])
    expect(loadStrategies('bo@x.com', NOW, st).strategies.map(s => s.id)).toEqual(['b'])
    expect(loadStrategies('new@x.com', NOW, st)).toMatchObject({ fresh: true, strategies: [] })
  })

  it('migrates the old shared key into the first user once, then deletes it', () => {
    const st = memStorage()
    st.setItem(LEGACY_KEY, stored([draft('old')]))
    expect(loadStrategies('ana@x.com', NOW, st).strategies.map(s => s.id)).toEqual(['old'])
    expect(st.m.has(LEGACY_KEY)).toBe(false)
    expect(loadStrategies('bo@x.com', NOW, st).fresh).toBe(true)
  })

  it('backs up unreadable or newer data instead of overwriting it, and starts empty', () => {
    const st = memStorage()
    st.setItem(strategiesKey('a@x.com'), '{not json')
    expect(loadStrategies('a@x.com', NOW, st)).toMatchObject({ strategies: [], fresh: false, backedUp: 'unreadable' })
    expect(st.getItem(backupKey('a@x.com'))).toBe('{not json')
    st.setItem(strategiesKey('b@x.com'), stored([draft()], STORE_VERSION + 1))
    expect(loadStrategies('b@x.com', NOW, st).backedUp).toBe('newer')
    expect(st.getItem(backupKey('b@x.com'))).toContain('"version":2')
    // a second backup never overwrites the first
    st.setItem(strategiesKey('a@x.com'), 'garbage')
    loadStrategies('a@x.com', NOW, st)
    expect(st.getItem(backupKey('a@x.com'))).toBe('{not json')
    expect(st.getItem(`${backupKey('a@x.com')}.${NOW}`)).toBe('garbage')
  })

  it('drops invalid strategies and counts them instead of crashing', () => {
    const st = memStorage()
    const live = { ...verified(), status: 'live' }
    st.setItem(strategiesKey('a@x.com'), stored([
      draft('ok'), {}, { ...draft('x'), spec: null }, draft('ok'),
      { ...live, id: 'zero-sl', spec: { ...live.spec, exits: { takeProfitPct: 4, stopLossPct: 0 } } },
    ]))
    // non-finite numbers survive JSON as 1e999 = Infinity
    const raw = st.getItem(strategiesKey('a@x.com'))!.replace('"riskCeiling":5000', '"riskCeiling":1e999')
    st.setItem(strategiesKey('a@x.com'), raw)
    const r = loadStrategies('a@x.com', NOW, st)
    // the first 'ok' now has an infinite ceiling and is dropped; its duplicate id is kept
    expect(r.strategies.map(s => s.id)).toEqual(['ok'])
    expect(r.dropped).toBe(4)
  })

  it('rejects zero capital, zero stops on runnable strategies and unknown values', () => {
    const d = draft()
    expect(parseStrategy(d)).toEqual(d)
    expect(parseStrategy({ ...d, spec: { ...d.spec, paperCapital: 0 } })).toBeNull()
    expect(parseStrategy({ ...d, status: 'gone' })).toBeNull()
    expect(parseStrategy({ ...d, spec: { ...d.spec, action: { ...d.spec.action, side: 'HOLD' } } })).toBeNull()
    // a draft may hold a half-typed (0) stop; a paper-complete strategy may not
    const zero = { ...d.spec, exits: { takeProfitPct: 4, stopLossPct: 0 } }
    expect(parseStrategy({ ...d, spec: zero })).not.toBeNull()
    expect(parseStrategy({ ...verified(), spec: zero })).toBeNull()
    // runs saved with the old numeric hash load, but can never match
    const old = { ...verified(), paper: { ...verified().paper!, specHash: 12345 } }
    expect(parseStrategy(old)?.paper?.specHash).toBe('legacy-12345')
  })

  it('removes every key of a deleted user and moves data on an email change', () => {
    const st = memStorage()
    saveStrategies('a@x.com', [draft()], st)
    st.setItem(ledgerKey('a@x.com'), '[]')
    saveStrategies('b@x.com', [draft('b')], st)
    moveUserData('a@x.com', 'c@x.com', st)
    expect(st.m.has(strategiesKey('a@x.com'))).toBe(false)
    expect(st.getItem(ledgerKey('c@x.com'))).toBe('[]')
    moveUserData('a@x.com', 'c@x.com', st) // second call is a no-op
    expect(loadStrategies('c@x.com', NOW, st).strategies).toHaveLength(1)
    removeUserData('c@x.com', st)
    expect([...st.m.keys()]).toEqual([strategiesKey('b@x.com')])
  })
})

describe('status repair on load', () => {
  it('demotes live/paused strategies without a completed paper run of the current spec', () => {
    const fake = { ...draft(), status: 'live' as const, algoId: 'NCT-1-AA' }
    expect(reconcileStatus(fake)).toMatchObject({ status: 'draft', algoId: null })
    const live = transition(verified(), { type: 'activate' }, ctx).strategy
    expect(live.status).toBe('live')
    expect(reconcileStatus(live)).toBe(live)
    // the spec was edited by hand after the paper run
    const edited = { ...live, spec: { ...live.spec, riskCeiling: 4000 } }
    const fixed = reconcileStatus(edited)
    expect(fixed.status).toBe('draft')
    expect(fixed.live?.status).toBe('stopped')
    expect(reconcileStatus({ ...draft(), status: 'paper_complete' }).status).toBe('draft')
    expect(reconcileStatus({ ...draft(), status: 'paper_running' })).toMatchObject({ status: 'draft', paper: null })
  })

  it('gives duplicate Algo-IDs a fresh one', () => {
    const live = transition(verified(), { type: 'activate' }, ctx).strategy
    const twin = { ...live, id: 'twin' }
    const { strategies } = reconcileAll([live, twin], () => 'NCT-2222-BB')
    expect(strategies.map(s => s.algoId)).toEqual(['NCT-1111-AA', 'NCT-2222-BB'])
  })

  it('reports what it repaired in one line', () => {
    const st = memStorage()
    st.setItem(strategiesKey('a@x.com'), stored([{ ...draft(), status: 'live', algoId: 'X' }, {}]))
    const r = loadUserStrategies('a@x.com', NOW, st)
    expect(r.strategies[0].status).toBe('draft')
    expect(r.note).toMatch(/1 saved strategy was unreadable/)
    expect(r.note).toMatch(/1 strategy was moved back to draft/)
  })
})

/** What older versions seeded on a first sign-in: every sample, paper-complete ones with a real run. */
const oldSeed = (at = NOW): Strategy[] => SAMPLE_STRATEGIES.map(x => {
  const s: Strategy = { ...structuredClone(x), createdAt: at, updatedAt: at }
  return s.status === 'paper_complete' ? { ...s, paper: completedPaperRun(s.spec, at, feed) } : s
})

const activated = (s: Strategy, at: number): Strategy => {
  const r = transition(s, { type: 'activate' }, { ...ctx, now: at })
  if (!r.ok) throw new Error(r.reason)
  return r.strategy
}

describe('first sign-in and the sample migration', () => {
  it('a first sign-in starts empty: nothing is seeded', () => {
    expect(loadUserStrategies('a@x.com', NOW, memStorage())).toEqual({ strategies: [], note: '' })
  })

  it('removes samples an older version seeded and nobody touched', () => {
    const st = memStorage()
    saveStrategies('a@x.com', oldSeed(), st)
    const r = loadUserStrategies('a@x.com', NOW + 86_400_000, st)
    expect(r.strategies).toEqual([])
    expect(r.note).toMatch(new RegExp(`Removed ${SAMPLE_STRATEGIES.length} unused example strategies`))
  })

  it('never deletes a strategy the user created or edited', () => {
    const seeded = oldSeed()
    const byId = (id: string) => seeded.find(s => s.id === id)!
    const later = NOW + 60_000
    const tcs = byId('sample-tcs-rsi')
    const rel = byId('sample-reliance-ma')
    const kept: Strategy[] = [
      // Created by the user, even with a sample's exact rules and name.
      { ...createStrategy({ id: 'mine', name: rel.name, spec: rel.spec, now: NOW }) },
      // Spec edited (updateSpec sets updatedAt).
      { ...tcs, spec: { ...tcs.spec, riskCeiling: 4000 }, updatedAt: later },
      // Edited then changed back: updatedAt still moved, so it is the user's.
      { ...tcs, id: 'sample-wipro-volume', name: byId('sample-wipro-volume').name, spec: byId('sample-wipro-volume').spec, updatedAt: later },
      // Renamed only.
      { ...byId('sample-icici-bands'), name: 'My ICICI idea', updatedAt: later },
      // Moved through the lifecycle (activated with the real lifecycle: live run and Algo-ID).
      activated(rel, later),
    ]
    for (const s of kept) expect(isUntouchedSample(s), s.id + ' ' + s.name).toBe(false)
    for (const s of kept) expect(parseStrategy(JSON.parse(JSON.stringify(s))), s.id + ' ' + s.name).not.toBeNull()
    const st = memStorage()
    saveStrategies('a@x.com', kept, st)
    const r = loadUserStrategies('a@x.com', NOW + 86_400_000, st)
    expect(r.strategies.map(s => s.id).sort(), r.note).toEqual(kept.map(s => s.id).sort())
    expect(r.note).not.toMatch(/Removed/)
  })

  it('removes only the untouched ones from a mixed list', () => {
    const seeded = oldSeed()
    const edited = { ...seeded[1], name: 'Renamed', updatedAt: NOW + 1 }
    const own = createStrategy({ id: 'own', now: NOW })
    const r = removeUntouchedSamples([seeded[0], edited, own, seeded[2], seeded[3]])
    expect(r.removed).toBe(3)
    expect(r.strategies).toEqual([edited, own])
  })
})

describe('Algo-IDs', () => {
  it('never reuse an existing id', () => {
    const seq = [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5]
    let i = 0
    const random = () => seq[i++ % seq.length]
    const first = makeAlgoId(new Set(), random)
    const second = makeAlgoId(new Set([first]), random)
    expect(second).not.toBe(first)
    expect(takenAlgoIds([{ ...draft(), algoId: 'A' }, draft('b')])).toEqual(new Set(['A']))
  })
})

describe('?stage= and the start route', () => {
  const base: Route = { stage: 'login', screen: 'strategies', brokerStep: 'select' }
  const out = { signedIn: false, brokerLinked: false, brokerPick: null }
  const inside = { signedIn: true, brokerLinked: true, brokerPick: null }

  it('reads ?stage= only in development', () => {
    expect(propsFromUrl('?stage=app', true).startStage).toBe('app')
    expect(propsFromUrl('?stage=app', false).startStage).toBeUndefined()
  })

  it('never lets a signed-out visitor into the app', () => {
    expect(startRoute(base, out, null, 'app').stage).toBe('login')
    expect(startRoute(base, out, null, 'broker').stage).toBe('login')
    expect(startRoute(base, out, { stage: 'app', screen: 'audit' }).stage).toBe('login')
    expect(startRoute(base, out, null).stage).toBe('login')
    expect(startRoute(base, inside, null, 'signup')).toMatchObject({ stage: 'app', screen: 'strategies' })
    expect(startRoute(base, inside, null)).toMatchObject({ stage: 'app' })
  })
})

describe('specHash at activation', () => {
  it('refuses activation when the spec differs from the tested one in any field', () => {
    const s = verified()
    expect(canActivate(s, INSTRUMENTS).ok).toBe(true)
    expect(canActivate({ ...s, spec: { ...s.spec, riskCeiling: s.spec.riskCeiling + 1 } }, INSTRUMENTS).ok).toBe(false)
    expect(canActivate({ ...s, spec: defaultSpec('TCS', 4120) }, INSTRUMENTS).ok).toBe(false)
  })
})

describe('notification read state', () => {
  it('is saved per user, falls back when missing or unreadable, and goes with delete and email change', () => {
    const st = memStorage()
    expect(loadNotifReadAt('a@x.com', 7, st)).toBe(7)
    expect(saveNotifReadAt('A@X.com ', 12345, st)).toBe(true)
    expect(loadNotifReadAt('a@x.com', 7, st)).toBe(12345)
    expect(loadNotifReadAt('b@x.com', 7, st)).toBe(7)
    st.setItem(notifReadKey('b@x.com'), 'junk')
    expect(loadNotifReadAt('b@x.com', 7, st)).toBe(7)
    moveUserData('a@x.com', 'c@x.com', st)
    expect(loadNotifReadAt('c@x.com', 7, st)).toBe(12345)
    expect(loadNotifReadAt('a@x.com', 7, st)).toBe(7)
    removeUserData('c@x.com', st)
    expect(loadNotifReadAt('c@x.com', 7, st)).toBe(7)
    const full = { ...memStorage(), setItem: () => { throw new Error('quota') } }
    expect(saveNotifReadAt('a@x.com', 1, full)).toBe(false)
  })
})

describe('seeded drafts are complete', () => {
  const sentence = (sp: Strategy['spec']) => strategySentence(sp).map(p => p.t).join('')
  const asDraft = (id: string): Strategy => ({ ...structuredClone(SAMPLE_STRATEGIES.find(x => x.id === id)!), status: 'draft' })

  it('every sample reads as a full sentence with a real stock and a sane risk', () => {
    for (const s of SAMPLE_STRATEGIES) {
      expect(sentence(s.spec), s.name).not.toContain('—')
      expect(INSTRUMENTS.some(i => i.symbol === s.spec.action.symbol), s.name).toBe(true)
      expect(s.spec.riskCeiling).toBeGreaterThan(0)
      expect(s.spec.riskCeiling).toBeLessThanOrEqual(s.spec.paperCapital)
    }
  })

  it('a saved sample draft with blank stocks gets them back (TCS Oversold Bounce)', () => {
    const tcs = asDraft('sample-tcs-rsi')
    const broken: Strategy = {
      ...tcs, spec: { ...tcs.spec, action: { ...tcs.spec.action, symbol: '' }, conditions: tcs.spec.conditions.map(c => ({ ...c, symbol: ' ' })) },
    }
    expect(sentence(broken.spec)).toContain('—')
    const fixed = completeSeededDraft(broken)!
    expect(fixed.spec.action.symbol).toBe('TCS')
    expect(fixed.spec.conditions.every(c => c.symbol === 'TCS')).toBe(true)
    expect(sentence(fixed.spec)).not.toContain('—')
    expect(errorsOf(validateSpec(fixed.spec, INSTRUMENTS))).toEqual([])
  })

  it('keeps a stock the user picked, and fills the other blanks with it', () => {
    const tcs = asDraft('sample-tcs-rsi')
    const edited = { ...tcs, spec: { ...tcs.spec, action: { ...tcs.spec.action, symbol: '' }, conditions: tcs.spec.conditions.map(c => ({ ...c, symbol: 'INFY' })) } }
    expect(completeSeededDraft(edited)!.spec.action.symbol).toBe('INFY')
  })

  it('a runaway risk on the RELIANCE MA Cross draft goes back to the sample risk', () => {
    const rel = asDraft('sample-reliance-ma')
    const fixed = completeSeededDraft({ ...rel, spec: { ...rel.spec, riskCeiling: 25009099999 } })!
    expect(fixed.spec.riskCeiling).toBe(20000)
    for (const bad of [0, -1, 2500.5, rel.spec.paperCapital + 1]) {
      expect(completeSeededDraft({ ...rel, spec: { ...rel.spec, riskCeiling: bad } })!.spec.riskCeiling).toBe(20000)
    }
  })

  it('leaves complete drafts, non-drafts and the user\'s own strategies alone', () => {
    expect(completeSeededDraft(asDraft('sample-reliance-ma'))).toBeNull()
    const rel = SAMPLE_STRATEGIES.find(x => x.id === 'sample-reliance-ma')!
    expect(completeSeededDraft({ ...rel, status: 'paper_complete', spec: { ...rel.spec, riskCeiling: 9e12 } })).toBeNull()
    const own = { ...draft(), spec: { ...draft().spec, action: { ...draft().spec.action, symbol: '' } } }
    expect(completeSeededDraft(own)).toBeNull()
  })

  it('repairs on load and says so', () => {
    const st = memStorage()
    const tcs = asDraft('sample-tcs-rsi')
    st.setItem(strategiesKey('a@x.com'), stored([{ ...tcs, spec: { ...tcs.spec, action: { ...tcs.spec.action, symbol: '' }, riskCeiling: 25009099999 } }]))
    const r = loadUserStrategies('a@x.com', NOW, st)
    expect(r.strategies[0].spec).toMatchObject({ action: { symbol: 'TCS' }, riskCeiling: 5000 })
    expect(r.note).toMatch(/Restored a missing stock or an out-of-range risk on 1 sample draft\./)
  })
})
