/**
 * URL <-> app-state mapping.
 *
 * The app is still driven by the `stage` / `screen` / `brokerStep` state in
 * useApp; this module only turns that state into a hash URL (and back), so
 * every screen has its own history entry. That is what makes the browser's
 * back / forward buttons, refresh and deep links work without a router
 * dependency.
 *
 * Hash URLs (`#/builder`) rather than paths (`/builder`) so the build works on
 * any static host without server-side rewrite rules.
 */
import type { BrokerStep, Screen, Stage } from './types'

/** `id`: the strategy open on the builder or the monitor (`#/builder/<id>`, `#/monitor/<id>`). */
export type Route = { stage: Stage; screen: Screen; brokerStep: BrokerStep; id?: string | null }

/** What the guard needs to know about the visitor. */
export type Access = {
  signedIn: boolean
  brokerLinked: boolean
  brokerPick: string | null
  /** The signed-in user's strategy ids; an id outside it redirects to the strategy list. */
  strategyIds?: ReadonlySet<string>
}

/** Screens whose URL can name a strategy. */
const ID_SCREENS: Screen[] = ['builder', 'monitor']

const SCREENS: Screen[] = ['strategies', 'builder', 'monitor', 'audit', 'settings']

const BROKER_SEGMENT: Record<BrokerStep, string> = {
  select: '',
  oauth: 'authorise',
  done: 'connected',
}

export const SCREEN_LABEL: Record<Screen, string> = {
  strategies: 'Strategies',
  builder: 'Strategy Builder',
  monitor: 'Live Monitor',
  audit: 'Audit Log',
  settings: 'Account & Settings',
}

export function routeToHash(r: Route): string {
  switch (r.stage) {
    case 'signup':
      return '#/signup'
    case 'login':
      return '#/login'
    case 'broker':
      return r.brokerStep === 'select' ? '#/broker' : `#/broker/${BROKER_SEGMENT[r.brokerStep]}`
    case 'app':
      return r.id && ID_SCREENS.includes(r.screen) ? `#/${r.screen}/${encodeURIComponent(r.id)}` : `#/${r.screen}`
  }
}

/**
 * Parses a location hash. Returns null when the hash is empty or isn't one of
 * ours (e.g. a stray `#section` anchor), so the caller can fall back.
 */
export function hashToRoute(hash: string): Partial<Route> | null {
  if (!hash.startsWith('#/')) return null
  const [a = '', b = '', ...rest] = hash.slice(2).replace(/\/+$/, '').split('/')
  if (rest.length) return null

  if ((a === 'signup' || a === 'login') && b === '') return { stage: a }
  if (a === 'broker') {
    const step = (Object.keys(BROKER_SEGMENT) as BrokerStep[]).find(k => BROKER_SEGMENT[k] === b)
    return step ? { stage: 'broker', brokerStep: step } : null
  }
  if ((SCREENS as string[]).includes(a) && b === '') return { stage: 'app', screen: a as Screen, id: null }
  if ((ID_SCREENS as string[]).includes(a) && b !== '') {
    let id: string
    try {
      id = decodeURIComponent(b)
    } catch {
      return null
    }
    return { stage: 'app', screen: a as Screen, id }
  }
  return null
}

/**
 * Sends a visitor somewhere they are allowed to be: the app needs a session
 * and a linked broker, the auth forms are pointless once signed in, and the
 * later broker steps need a broker picked first.
 */
export function guardRoute(r: Route, a: Access): Route {
  if ((r.stage === 'app' || r.stage === 'broker') && !a.signedIn) return { ...r, stage: 'login' }
  if ((r.stage === 'signup' || r.stage === 'login') && a.signedIn) {
    return a.brokerLinked
      ? { ...r, stage: 'app', screen: 'strategies' }
      : { ...r, stage: 'broker', brokerStep: 'select' }
  }
  if (r.stage === 'app' && !a.brokerLinked) return { ...r, stage: 'broker', brokerStep: 'select' }
  if (r.stage === 'app' && r.id && a.strategyIds && !a.strategyIds.has(r.id)) {
    return { ...r, screen: 'strategies', id: null }
  }
  if (r.stage === 'broker' && r.brokerStep !== 'select' && !a.brokerPick) {
    return { ...r, brokerStep: 'select' }
  }
  return r
}

/**
 * The first page: a URL hash wins, then a (dev-only) `?stage=`, then the
 * session decides between the app and log in. Always guarded.
 */
export function startRoute(base: Route, a: Access, fromHash: Partial<Route> | null, startStage?: Stage): Route {
  const target: Route = fromHash
    ? { ...base, ...fromHash }
    : { ...base, stage: startStage ?? (a.signedIn ? 'app' : 'login') }
  return guardRoute(target, a)
}

export function titleFor(r: Route): string {
  const base = 'NoCodeTrader'
  switch (r.stage) {
    case 'signup':
      return `Create account · ${base}`
    case 'login':
      return `Log in · ${base}`
    case 'broker':
      return `Connect broker · ${base}`
    case 'app':
      return `${SCREEN_LABEL[r.screen]} · ${base}`
  }
}
