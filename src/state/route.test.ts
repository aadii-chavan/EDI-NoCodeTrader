import { describe, expect, it } from 'vitest'
import { guardRoute, hashToRoute, routeToHash, titleFor } from './route'
import type { Access, Route } from './route'

const base: Route = { stage: 'app', screen: 'strategies', brokerStep: 'select' }
const signedIn: Access = { signedIn: true, brokerLinked: true, brokerPick: null }
const signedOut: Access = { signedIn: false, brokerLinked: false, brokerPick: null }

describe('routeToHash / hashToRoute', () => {
  const cases: [Partial<Route>, string][] = [
    [{ stage: 'landing' }, '#/'],
    [{ stage: 'signup' }, '#/signup'],
    [{ stage: 'login' }, '#/login'],
    [{ stage: 'broker', brokerStep: 'select' }, '#/broker'],
    [{ stage: 'broker', brokerStep: 'oauth' }, '#/broker/authorise'],
    [{ stage: 'broker', brokerStep: 'done' }, '#/broker/connected'],
    [{ stage: 'app', screen: 'strategies' }, '#/strategies'],
    [{ stage: 'app', screen: 'builder' }, '#/builder'],
    [{ stage: 'app', screen: 'monitor' }, '#/monitor'],
    [{ stage: 'app', screen: 'audit' }, '#/audit'],
    [{ stage: 'app', screen: 'settings' }, '#/settings'],
  ]

  it.each(cases)('%o <-> %s', (partial, hash) => {
    expect(routeToHash({ ...base, ...partial })).toBe(hash)
    expect(hashToRoute(hash)).toEqual(partial)
  })

  it('tolerates a trailing slash', () => {
    expect(hashToRoute('#/audit/')).toEqual({ stage: 'app', screen: 'audit' })
  })

  it('ignores empty, foreign and unknown hashes', () => {
    expect(hashToRoute('')).toBeNull()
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
    expect(guardRoute({ ...base, stage: 'landing' }, signedOut).stage).toBe('landing')
    expect(guardRoute({ ...base, stage: 'landing' }, signedIn).stage).toBe('landing')
    expect(guardRoute({ ...base, screen: 'audit' }, signedIn)).toEqual({ ...base, screen: 'audit' })
  })
})

describe('titleFor', () => {
  it('names the screen', () => {
    expect(titleFor({ ...base, screen: 'monitor' })).toBe('Live Monitor · NoCodeTrader')
  })
})
