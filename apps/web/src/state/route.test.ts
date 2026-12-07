import { describe, expect, it } from 'vitest'
import { guardRoute, hashToRoute, routeToHash, titleFor } from './route'
import type { Access, Route } from './route'

const base: Route = { stage: 'app', screen: 'strategies', brokerStep: 'select' }
const signedIn: Access = { signedIn: true, brokerLinked: true, brokerPick: null }
const signedOut: Access = { signedIn: false, brokerLinked: false, brokerPick: null }

describe('routeToHash / hashToRoute', () => {
  const cases: [Partial<Route>, string][] = [
    [{ stage: 'signup' }, '#/signup'],
    [{ stage: 'login' }, '#/login'],
    [{ stage: 'broker', brokerStep: 'select' }, '#/broker'],
    [{ stage: 'broker', brokerStep: 'oauth' }, '#/broker/authorise'],
    [{ stage: 'broker', brokerStep: 'done' }, '#/broker/connected'],
    [{ stage: 'app', screen: 'strategies', id: null }, '#/strategies'],
    [{ stage: 'app', screen: 'builder', id: null }, '#/builder'],
    [{ stage: 'app', screen: 'monitor', id: null }, '#/monitor'],
    [{ stage: 'app', screen: 'audit', id: null }, '#/audit'],
    [{ stage: 'app', screen: 'settings', id: null }, '#/settings'],
  ]

  it.each(cases)('%o <-> %s', (partial, hash) => {
    expect(routeToHash({ ...base, ...partial })).toBe(hash)
    expect(hashToRoute(hash)).toEqual(partial)
  })

  it('tolerates a trailing slash', () => {
    expect(hashToRoute('#/audit/')).toEqual({ stage: 'app', screen: 'audit', id: null })
  })

  it('ignores empty, foreign and unknown hashes', () => {
    expect(hashToRoute('')).toBeNull()
    expect(hashToRoute('#/')).toBeNull() // the old landing page URL
    expect(hashToRoute('#terms')).toBeNull()
    expect(hashToRoute('#/nope')).toBeNull()
    expect(hashToRoute('#/broker/elsewhere')).toBeNull()
    expect(hashToRoute('#/audit/extra')).toBeNull()
  })
})

describe('guardRoute', () => {
  it('sends signed-out visitors from the app to log in', () => {
    expect(guardRoute({ ...base, screen: 'builder' }, signedOut).stage).toBe('login')
    expect(guardRoute({ ...base, stage: 'broker' }, signedOut).stage).toBe('login')
  })

  it('skips the auth forms once signed in', () => {
    expect(guardRoute({ ...base, stage: 'login' }, signedIn)).toMatchObject({
      stage: 'app', screen: 'strategies',
    })
    expect(guardRoute({ ...base, stage: 'signup' }, { ...signedIn, brokerLinked: false })).toMatchObject({
      stage: 'broker', brokerStep: 'select',
    })
  })

  it('requires a linked broker before the app', () => {
    expect(guardRoute(base, { ...signedIn, brokerLinked: false })).toMatchObject({
      stage: 'broker', brokerStep: 'select',
    })
  })

  it('needs a broker picked before the later broker steps', () => {
    const oauth: Route = { ...base, stage: 'broker', brokerStep: 'oauth' }
    expect(guardRoute(oauth, signedIn).brokerStep).toBe('select')
    expect(guardRoute(oauth, { ...signedIn, brokerPick: 'Upstox' }).brokerStep).toBe('oauth')
  })

  it('leaves allowed routes alone', () => {
    expect(guardRoute({ ...base, stage: 'login' }, signedOut).stage).toBe('login')
    expect(guardRoute({ ...base, screen: 'audit' }, signedIn)).toEqual({ ...base, screen: 'audit' })
  })
})

describe('strategy ids in the URL', () => {
  it('puts the open strategy in builder and monitor URLs, and reads it back', () => {
    expect(routeToHash({ ...base, screen: 'builder', id: 's-1' })).toBe('#/builder/s-1')
    expect(routeToHash({ ...base, screen: 'monitor', id: 'sample-tcs-rsi' })).toBe('#/monitor/sample-tcs-rsi')
    expect(hashToRoute('#/builder/s-1')).toEqual({ stage: 'app', screen: 'builder', id: 's-1' })
    expect(hashToRoute('#/monitor/sample-tcs-rsi/')).toEqual({ stage: 'app', screen: 'monitor', id: 'sample-tcs-rsi' })
    // ids are URL-encoded
    expect(routeToHash({ ...base, screen: 'builder', id: 'a b/c' })).toBe('#/builder/a%20b%2Fc')
    expect(hashToRoute('#/builder/a%20b%2Fc')).toMatchObject({ id: 'a b/c' })
    expect(hashToRoute('#/builder/%E0%A4')).toBeNull() // malformed encoding
    // other screens never carry an id
    expect(routeToHash({ ...base, screen: 'audit', id: 's-1' })).toBe('#/audit')
    expect(hashToRoute('#/audit/s-1')).toBeNull()
  })

  it('sends unknown ids to the strategy list, and still guards signed-out visitors', () => {
    const access: Access = { ...signedIn, strategyIds: new Set(['s-1']) }
    expect(guardRoute({ ...base, screen: 'builder', id: 's-1' }, access)).toMatchObject({ screen: 'builder', id: 's-1' })
    expect(guardRoute({ ...base, screen: 'builder', id: 'other' }, access)).toMatchObject({ stage: 'app', screen: 'strategies', id: null })
    expect(guardRoute({ ...base, screen: 'monitor', id: 'other' }, access)).toMatchObject({ screen: 'strategies' })
    expect(guardRoute({ ...base, screen: 'builder', id: 's-1' }, { ...signedOut, strategyIds: new Set() }).stage).toBe('login')
  })
})

describe('titleFor', () => {
  it('names the screen', () => {
    expect(titleFor({ ...base, screen: 'monitor' })).toBe('Live Monitor · NoCodeTrader')
  })
})
