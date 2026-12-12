import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  INSTRUMENTS, inr, priceOf, rupees, numIN, isMarketOpen, istDayStart, nextMarketOpen, buildReport,
  requiredDays, COMPARATOR_HINT, INDICATORS, TIMEFRAMES, comparatorSpec, defaultCondition,
  indicatorSpec, rightIndicatorsFor, valueKindOf, comparatorOptions, draftIssues, draftOf, fieldText,
  pickCompare, pickComparator, pickLeft, pickLine, pickRight, pickTimeframe, setNumber, setSymbol,
  canActivate, canGoLive, canStartPaper, isLocked, transition, createStrategy, defaultSpec,
  displayName, renameStrategy, specHash, strategySentence, updateSpec, errorsOf, validateSpec,
  warningsOf, EXECUTED_TYPES, ledgerCsv, orderRef, parseStrategy,
} from '@nct/core'
import type {
  PaperEvent, PaperRun, Comparator, Join, Operand, Timeframe, LifecycleAction, Strategy, LedgerEntry, ChainStatus,
  LedgerType,
} from '@nct/core'
import { istClock, istDate, shareGrammar } from '../lib/uiFormat'
import { clearSession, hasBrokerAccess, loadSession, nameFromEmail, saveSession } from '../lib/session'
import type { Session } from '../lib/session'
import {
  loadNotifReadAt, moveUserData, normEmail, removeUserData, saveNotifReadAt, saveStrategies,
} from './strategyStore'
import { loadUserStrategies } from './userData'
import type { UserLoad } from './userData'
import { FORM_DAYS, formFromSpec, riskInput, specFromForm } from './strategyForm'
import type { RiskInput } from './strategyForm'
import { readPaperSpeed } from './paperClock'
import { FEED, lifecycleCtx, usePaperRunner } from './usePaperRunner'
import { useLedger } from './useLedger'
import { notificationsFrom } from './notifications'
import { SCREEN_LABEL, guardRoute, hashToRoute, routeToHash, startRoute, titleFor } from './route'
import type { Route } from './route'
import { STATIC_IP_TEXT } from '../server/mode'
import { refPriceOf } from './refPrices'
import { SAVE_TEXT, isListed, markNew, markSaved, noteEdit, persistable, renameSaved, saveStateOf } from './drafts'
import type { AppProps, AppState, CondDraft, Pill, Screen } from './types'

/** The "broker" name saved in the session once the server connection step is done. */
export const SERVER_LINK = 'NoCodeTrader server'

/** Good enough for a demo form: something@something.something */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Persisted strategies are written at most this often while runs tick. */
const SAVE_MS = 3000
/** Decision-feed entries shown on the Live Monitor. */
const FEED_SHOWN = 40


const newId = () => `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

const istDay = istDate

/** Pauses every live strategy; an open position is closed at the current price first. */
export function pauseAllLive(s: AppState): AppState {
  const ctx = lifecycleCtx(s.strategies, s.now)
  let changed = false
  const strategies = s.strategies.map(st => {
    if (st.status !== 'live') return st
    changed = true
    return transition(st, { type: 'pause' }, ctx).strategy
  })
  return changed ? { ...s, strategies } : s
}

const selectedOf = (s: AppState) => s.strategies.find(x => x.id === s.selectedId) ?? null
/** The builder form is editable only for drafts. */
const formLocked = (s: AppState) => selectedOf(s)?.status !== 'draft'

/** Applies a form patch and writes the resulting spec to the selected draft (in memory: Save draft stores it). */
export function withSpec(s: AppState, patch: Partial<AppState>): AppState {
  const next = { ...s, ...patch }
  const st = selectedOf(next)
  if (!st) return next
  const updated = updateSpec(st, specFromForm(next, st.spec), Date.now())
  if (updated === st) return next
  return {
    ...next, strategies: next.strategies.map(x => (x.id === st.id ? updated : x)),
    unsaved: noteEdit(next.unsaved, st), savedFlash: null,
  }
}

/** Loads a strategy's own spec into the builder form. */
function openStrategy(s: AppState, id: string): Partial<AppState> {
  const st = s.strategies.find(x => x.id === id)
  if (!st) return {}
  return { selectedId: id, ...formFromSpec(st.spec), suggest: null, notice: '' }
}

export function newDraft(s: AppState): Partial<AppState> {
  const st = createStrategy({ id: newId(), spec: defaultSpec('RELIANCE', refPriceOf('RELIANCE')), now: Date.now() })
  const strategies = s.strategies.concat(st)
  return { strategies, unsaved: markNew(s.unsaved, st.id), ...openStrategy({ ...s, strategies }, st.id) }
}

/** Save draft: the selected draft's current rules and name become what is stored, at once. */
export function saveDraftOf(s: AppState): Partial<AppState> {
  const st = selectedOf(s)
  if (!st || st.status !== 'draft') return {}
  return { unsaved: markSaved(s.unsaved, st.id), savedFlash: st.id, saveTick: s.saveTick + 1 }
}

/** The builder always shows a strategy: the selected one, else the latest draft, else a new draft. */
function ensureSelected(s: AppState): Partial<AppState> {
  if (selectedOf(s)) return {}
  const recent = s.strategies
    .filter(x => x.status === 'draft' || x.status === 'paper_running' || x.status === 'paper_complete')
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return recent ? openStrategy(s, recent.id) : newDraft(s)
}


/** The run a strategy is showing: its live run once activated, otherwise its paper run. */
const runOf = (st: Strategy): PaperRun | null =>
  st.status === 'live' || st.status === 'paused' ? st.live : st.paper

const runPnl = (run: PaperRun | null) => (run ? run.trades.reduce((a, t) => a + t.netPnl, 0) : 0)

/**
 * The in-app engine (paper runs, simulated live runs, their P&L, the Monitor's
 * prices and chart, the strategy sparklines, notifications) runs on core's
 * built-in sample price feed, not market data. Everything it shows says so.
 * Real prices: the Builder's "Real price" panel and "Run on real data".
 */
export const SAMPLE_PRICES_NOTE = 'Sample prices: simulated on the built-in price feed, not real market data.'

/** Latest price of the sample feed at `now` (last close when the market is shut). Not a real price. */
function lastPrice(sym: string, now: number): number {
  return FEED.getQuote(sym, now) ?? FEED.getBars(sym, '1m', 1, now)[0]?.c ?? priceOf(sym)
}

const EVENT_TAG: Record<PaperEvent['kind'], string> = {
  scan: 'Scan', signal: 'Signal', validation: 'Validation', sizing: 'Sizing', compliance: 'Compliance',
  fill: 'Order', exit: 'Exit', reject: 'Rejected', session: 'Market', complete: 'Complete', gap: 'Gap',
}

/** Strategies the Live Monitor can show: anything with a paper or live run that isn't a draft. */
const monitorableOf = (s: AppState) => s.strategies.filter(st => st.status !== 'draft' && runOf(st) !== null)

/** The strategy the monitor shows: the chosen one, else the first. */
const monitorTarget = (s: AppState): string | null => {
  const list = monitorableOf(s)
  return (list.find(m => m.id === s.monitorId) ?? list[0])?.id ?? null
}

type Decision = 'Executed' | 'Rejected' | 'Logged'
/** Fills and exits executed (simulated), rejections rejected; signals, gaps and lifecycle changes are logged. */
export const decisionOf = (t: LedgerType): Decision =>
  EXECUTED_TYPES.has(t) ? 'Executed' : t === 'rejection' ? 'Rejected' : 'Logged'

/** Shown wherever a run's progress is: there is no backend to keep runs going. */
const RUN_NOTE = 'Paper runs advance only while the app is open.'

const STATUS_TEXT: Record<Strategy['status'], string> = {
  draft: 'Draft', paper_running: 'Paper run', paper_complete: 'Paper done', live: 'Active', paused: 'Paused',
}
/** A draft that still holds a paper run for an earlier version of its rules. */
export const outdatedPaper = (st: Strategy) =>
  st.status === 'draft' && st.paper !== null && st.paper.specHash !== specHash(st.spec)
/** The status shown for a strategy, wherever it is listed. */
export const statusLabelOf = (st: Strategy) => (outdatedPaper(st) ? 'Paper run (outdated)' : STATUS_TEXT[st.status])

/** Left-operand option that turns condition 1 into a two-stock comparison. */
const COMPARE_LABEL = 'Compare two stocks'
const FIXED_VALUE = 'Fixed value'

/** One numeric input on a condition card. */
export type CondField = {
  key: string
  label: string
  text: string
  error: string
  prefix: string
  hint: string
  onChange: (v: string) => void
}

export const DEFAULT_PROPS: AppProps = {
  emptyState: false,
  connectionLost: false,
  ghostDecor: true,
  showPills: true,
}

const INITIAL: AppState = {
  screen: 'strategies',
  stage: 'login',
  brokerStep: 'select', brokerPick: null, brokerName: 'Dhan', brokerConnectedAt: null,
  signedIn: false, brokerLinked: false, backTo: 'strategies',
  authError: '', forgotNote: false, menuOpen: false,
  profileEditing: false, profileDraft: { name: '', email: '' },
  pwOpen: false, pwCur: '', pwNew: '', pwNew2: '', pwMsg: null,
  oClient: '', oPw: '', oTotp: '',
  suName: '', suEmail: '', suPw: '', suPw2: '',
  liEmail: '', liPw: '',
  // Shown only before sign-in fills them; sign-in is local to this browser (demo account).
  profileName: 'Demo user', profileEmail: '',
  notifOpen: false, readAt: 0, confirmGoLive: false,
  connLost: null,
  prefs: { exec: true, reject: true, pause: true },
  disconnect: 'idle', deleteText: '',
  ...formFromSpec(defaultSpec()),
  suggest: null,
  owner: null, loadNote: '',
  strategies: [], selectedId: null, notice: '', now: 0,
  unsaved: {}, savedFlash: null, saveTick: 0,
  renaming: null,
  monitorId: null,
  filters: { day: 'All dates', decision: 'All', mode: 'All', symbol: 'All' },
  density: 'list', openRow: null, exported: false,
}

type Patch = Partial<AppState> | ((s: AppState) => Partial<AppState>)

export const routeOf = (s: AppState): Route => ({
  stage: s.stage, screen: s.screen, brokerStep: s.brokerStep,
  id: s.screen === 'builder' ? s.selectedId : s.screen === 'monitor' ? monitorTarget(s) : null,
})
const accessOf = (s: AppState) => ({
  signedIn: s.signedIn, brokerLinked: s.brokerLinked, brokerPick: s.brokerPick,
  strategyIds: new Set(s.strategies.map(x => x.id)),
})

/** Puts a (guarded) route into the state: the builder opens the strategy it names, the monitor selects it. */
export function withRoute(s: AppState, r: Route): AppState {
  const next: AppState = { ...s, stage: r.stage, screen: r.screen, brokerStep: r.brokerStep }
  if (next.stage !== 'app') return next
  if (r.screen === 'builder') {
    return r.id && r.id !== s.selectedId ? { ...next, ...openStrategy(next, r.id) } : { ...next, ...ensureSelected(next) }
  }
  if (r.screen === 'monitor' && r.id) return { ...next, monitorId: r.id }
  return next
}

/** What the saved session should say for this state (the broker, or a disconnect). */
export const sessionOf = (s: AppState, over: Partial<Session> = {}): Session => ({
  name: s.profileName,
  email: s.profileEmail,
  broker: s.connLost === true || !s.brokerLinked ? null : s.brokerName,
  connectedAt: s.connLost === true ? null : s.brokerConnectedAt,
  connectionLost: s.connLost === true,
  ...over,
})

/** Transient UI that should not survive a change of page. */
const CLOSE_OVERLAYS: Partial<AppState> = {
  notifOpen: false, menuOpen: false, openRow: null, suggest: null, authError: '', forgotNote: false,
  confirmGoLive: false,
}

/** A broker is connected and not disconnected (needed to go live directly). */
export const brokerReadyOf = (s: Pick<AppState, 'brokerLinked' | 'connLost'>) => s.brokerLinked && s.connLost !== true

/**
 * First render: only a saved session signs the visitor in. A URL hash (deep
 * link, refresh, back/forward into the app) wins; then a dev-only `?stage=`;
 * then the session decides between the app and log in. Always guarded.
 */
export function initialState(propsIn: Partial<AppProps>, session: Session | null, load: UserLoad, owner: string | null, now: number): AppState {
  const s: AppState = {
    ...INITIAL,
    strategies: load.strategies, loadNote: load.note, owner, now,
    readAt: owner ? loadNotifReadAt(owner, now) : now,
    signedIn: !!session,
    brokerLinked: !!session && hasBrokerAccess(session),
    connLost: session?.connectionLost ? true : null,
    profileName: session?.name || INITIAL.profileName,
    profileEmail: session?.email || INITIAL.profileEmail,
    brokerName: session?.broker || INITIAL.brokerName,
    brokerConnectedAt: session?.connectedAt ?? null,
  }
  const fromHash = typeof window === 'undefined' ? null : hashToRoute(window.location.hash)
  return withRoute(s, startRoute(routeOf(s), accessOf(s), fromHash, propsIn.startStage))
}

/** The current URL with `?stage=` dropped (the hash takes over) and a new hash. */
function urlWithHash(hash: string): string {
  const q = new URLSearchParams(window.location.search)
  q.delete('stage')
  const search = q.toString()
  return window.location.pathname + (search ? `?${search}` : '') + hash
}

/** No server ledger (a real server, or none). */
const NO_LEDGER: { entries: LedgerEntry[]; status: ChainStatus | null } = { entries: [], status: null }

/**
 * `serverLedger`: DEMO_MODE only, the server's ledger of live-run decisions
 * (already re-verified by this browser); its rows join the audit log, marked DEMO.
 */
export function useApp(propsIn: Partial<AppProps> = {}, serverLedger: { entries: LedgerEntry[]; status: ChainStatus | null } = NO_LEDGER) {
  const props = { ...DEFAULT_PROPS, ...propsIn }
  // The zero-data variant (?empty=1) starts empty and never reads or writes the store.
  const empty = props.emptyState === true
  const [S, setRaw] = useState<AppState>(() => {
    const real = Date.now()
    const session = loadSession()
    const owner = session && !empty ? session.email : null
    const load: UserLoad = owner ? loadUserStrategies(owner, real) : { strategies: [], note: '' }
    // With ?paperSpeed the simulated clock may already be ahead of real time.
    const fast = readPaperSpeed(window.location.search, import.meta.env.DEV) > 1
    const ahead = fast ? Math.max(real, ...load.strategies.map(x => runOf(x)?.cursor ?? 0)) : real
    return initialState(propsIn, session, load, owner, ahead)
  })
  // Leaving a form that shouldn't be revisited with Back (log in, sign up, the
  // broker hand-off) replaces its history entry instead of pushing a new one.
  const replaceNext = useRef(true)

  const set = useCallback((patch: Patch) => {
    setRaw(s => ({ ...s, ...(typeof patch === 'function' ? patch(s) : patch) }))
  }, [])

  /** A builder edit: ignored unless the selected strategy is a draft; otherwise also updates its spec. */
  const editForm = useCallback((fn: (s: AppState) => Partial<AppState>) => {
    setRaw(s => (formLocked(s) ? s : withSpec(s, fn(s))))
  }, [])
  const touch = useCallback((patch: Partial<AppState>) => editForm(() => patch), [editForm])

  /** Runs a lifecycle action on a strategy; a refused action leaves its reason in `notice`. */
  const act = useCallback((id: string | null, action: LifecycleAction) => {
    setRaw(s => {
      const st = s.strategies.find(x => x.id === id)
      if (!st) return s
      const r = transition(st, action, { ...lifecycleCtx(s.strategies, s.now), brokerReady: brokerReadyOf(s) })
      if (!r.ok) return { ...s, notice: r.reason, confirmGoLive: false }
      return {
        ...s, notice: '', confirmGoLive: false, strategies: s.strategies.map(x => (x.id === st.id ? r.strategy : x)),
        unsaved: markSaved(s.unsaved, st.id),
      }
    })
  }, [])

  // usePaperRunner: advances running paper and live strategies on the (possibly sped-up) clock.
  const brokerDownProp = props.connectionLost === true
  usePaperRunner(setRaw, brokerDownProp)
  // The audit ledger follows the strategies; it is never edited by them.
  const ledger = useLedger(S.owner, S.strategies)
  const [saveFailed, setSaveFailed] = useState(false)

  // Persist the owner's strategies under their own key, throttled while runs
  // tick; flushed when the page is hidden and before the owner changes.
  const latest = useRef({ owner: S.owner, strategies: persistable(S.strategies, S.unsaved) })
  const saveTimer = useRef<number | null>(null)
  const flushSave = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    const { owner, strategies } = latest.current
    if (owner) setSaveFailed(!saveStrategies(owner, strategies))
  }, [])
  useEffect(() => {
    latest.current = { owner: S.owner, strategies: persistable(S.strategies, S.unsaved) }
    if (saveTimer.current !== null) return
    saveTimer.current = window.setTimeout(flushSave, SAVE_MS)
  }, [S.owner, S.strategies, S.unsaved, flushSave])
  // Save draft writes at once (this runs after the effect above has taken the new state).
  useEffect(() => {
    if (S.saveTick) flushSave()
  }, [S.saveTick, flushSave])
  useEffect(() => {
    window.addEventListener('pagehide', flushSave)
    return () => {
      window.removeEventListener('pagehide', flushSave)
      flushSave()
    }
  }, [flushSave])

  /** Switches the store to a signed-in user: their strategies (a first sign-in starts empty). */
  const signedInAs = (email: string, now: number): Partial<AppState> => {
    if (empty) return { owner: null, strategies: [], loadNote: '', selectedId: null, unsaved: {}, savedFlash: null }
    const load = loadUserStrategies(email, now)
    latest.current = { owner: email, strategies: load.strategies }
    return {
      owner: email, strategies: load.strategies, loadNote: load.note, selectedId: null, monitorId: null, unsaved: {}, savedFlash: null,
      readAt: loadNotifReadAt(email, now),
    }
  }

  /* ── URL sync: each page gets its own history entry ── */
  const route = routeOf(S)
  const hash = routeToHash(route)
  const title = titleFor(route)
  useEffect(() => {
    document.title = title
  }, [title])
  // Runs after every render (a string compare), not only when `hash` changes:
  // when Back or a typed URL is redirected by the guard to the page already
  // showing, the state's hash is unchanged but the address bar still needs fixing.
  useEffect(() => {
    if (window.location.hash === hash) {
      replaceNext.current = false
      return
    }
    if (replaceNext.current) window.history.replaceState(null, '', urlWithHash(hash))
    else window.history.pushState(null, '', urlWithHash(hash))
    replaceNext.current = false
    window.scrollTo(0, 0)
  })

  // Browser back / forward (and hand-edited hashes) drive the state.
  useEffect(() => {
    const onPop = () => {
      const r = hashToRoute(window.location.hash)
      // If the guard redirects, fix the URL in place rather than adding an entry.
      replaceNext.current = true
      setRaw(s => {
        const target: Route = r
          ? { ...routeOf(s), ...r }
          : { ...routeOf(s), stage: s.signedIn ? 'app' : 'login' }
        return withRoute({ ...s, ...CLOSE_OVERLAYS }, guardRoute(target, accessOf(s)))
      })
      window.scrollTo(0, 0)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Escape closes the notification panel and the account menu.
  const overlayOpen = S.notifOpen || S.menuOpen
  useEffect(() => {
    if (!overlayOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRaw(s => ({ ...s, notifOpen: false, menuOpen: false }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overlayOpen])

  const go = useCallback(
    (scr: Screen) => () =>
      set(s => ({
        ...CLOSE_OVERLAYS,
        screen: scr,
        stage: 'app' as const,
        // Settings is reached from anywhere, so remember where to go back to.
        backTo: scr === 'settings' && s.screen !== 'settings' ? s.screen : s.backTo,
        ...(scr === 'builder' ? ensureSelected(s) : null),
      })),
    [set],
  )

  /**
   * Ends the demo session and returns to log in (or sign up) with a clean
   * slate. The user's strategies stay in their own key for next time; with
   * `deleteData` (delete account) every key of that user is removed instead.
   */
  const signOut = useCallback((stage: 'login' | 'signup', deleteData = false) => {
    if (deleteData) {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
      saveTimer.current = null
      const { owner } = latest.current
      if (owner) removeUserData(owner)
    } else {
      flushSave()
    }
    latest.current = { owner: null, strategies: [] }
    clearSession()
    setRaw(s => ({ ...INITIAL, stage, now: s.now }))
  }, [flushSave])

  /** Applies an edit to condition i (drafts only). */
  const setDraft = useCallback(
    (i: number, edit: (d: CondDraft) => CondDraft) => {
      editForm(s => {
        const conds = s.conds.map((d, k) => (k === i ? edit(d) : d))
        const out: Partial<AppState> = { conds, suggest: null }
        const sym = conds[0]?.cond.symbol
        if (i === 0 && sym && sym !== s.conds[0]?.cond.symbol) out.actionSymbol = sym
        return out
      })
    },
    [editForm],
  )

  const sel = selectedOf(S)
  const locked = formLocked(S)
  const pills = props.showPills !== false
  const ghost = props.ghostDecor !== false

  /* ── conditions ── */
  const condIssues = S.conds.map(draftIssues)
  const condsValid = condIssues.every(x => Object.keys(x).length === 0)

  const conds = S.conds.map((d, i) => {
    const c = d.cond
    const issues = condIssues[i]
    const err = (field: string) => issues[field] ?? ''
    const ref = refPriceOf(c.symbol)
    const edit = (fn: (x: CondDraft) => CondDraft) => setDraft(i, fn)
    const isCmp = c.kind === 'compare'

    const field = (key: string, label: string, prefix = '', hint = ''): CondField => ({
      key, label, prefix, hint,
      text: fieldText(d, key),
      error: err(key),
      onChange: v => edit(x => setNumber(x, key, v)),
    })

    /** Param inputs + line picker for one side's indicator operand. */
    const operandEditor = (side: 'left' | 'right', op: Operand) => {
      if (op.kind !== 'indicator') return { params: [] as CondField[], line: null }
      const spec = indicatorSpec(op.indicator)
      const params = spec.params.map(p => field(`${side}.${p.key}`, p.label))
      const line = spec.lines
        ? {
            value: spec.lines.find(l => l.id === op.line)?.label ?? '',
            options: spec.lines.map(l => l.label),
            error: err(`${side}.line`),
            onChange: (label: string) => {
              const id = spec.lines?.find(l => l.label === label)?.id
              if (id) edit(x => pickLine(x, side, id))
            },
          }
        : null
      return { params, line }
    }

    const cmpSpecs = comparatorOptions(c)
    const cmpSpec = cmpSpecs.find(x => x.id === c.comparator) ?? comparatorSpec(c.comparator)
    const onCmp = (label: string) => {
      const id = cmpSpecs.find(x => x.label === label)?.id
      if (id) edit(x => pickComparator(x, id as Comparator, ref))
    }

    const left = c.kind === 'rule' ? operandEditor('left', c.left) : { params: [], line: null }
    const right = c.kind === 'rule' ? operandEditor('right', c.right) : { params: [], line: null }
    const leftOp = c.kind === 'rule' && c.left.kind === 'indicator' ? c.left : null
    const leftSpec = leftOp ? indicatorSpec(leftOp.indicator) : null

    // Right operand: a fixed value, or an indicator on the same scale as the left one.
    let rightOpts = [FIXED_VALUE]
    let rightValue = FIXED_VALUE
    let valueField: CondField | null = null
    let multiplier: CondField | null = null
    if (c.kind === 'rule') {
      if (!cmpSpec.pct) rightOpts = rightOpts.concat(rightIndicatorsFor(c.left).map(x => x.label))
      if (c.right.kind === 'indicator') {
        rightValue = indicatorSpec(c.right.indicator).label
        if (c.right.multiplier !== undefined) multiplier = field('right.multiplier', 'Multiplier', '', '×')
      } else if (cmpSpec.pct) {
        valueField = field('right.value', 'Percent move', '', '%')
      } else {
        const kind = valueKindOf(c.left)
        if (kind === 'price') {
          valueField = field('right.value', leftOp?.indicator === 'price' ? 'Price level' : 'Level', '₹')
        } else if (kind === 'percent') {
          valueField = field('right.value', `${leftSpec?.label ?? ''} level`, '', '0–100')
        } else if (kind === 'volume') {
          valueField = field('right.value', 'Volume', '', 'shares')
        } else {
          valueField = field('right.value', 'Value')
        }
      }
    }

    const q = S.suggest && S.suggest.i === i ? S.suggest : null
    const typed = q ? (q.field === 2 && c.kind === 'compare' ? c.symbol2 : c.symbol) : ''
    const suggestField = q ? q.field : 1

    return {
      num: i + 1,
      symbol: c.symbol,
      symbol2: c.kind === 'compare' ? c.symbol2 : '',
      isCompare: isCmp, isSingle: !isCmp, locked,
      hasJoin: i > 0, removable: i > 0 && !locked,
      errors: {
        symbol: err('symbol'), symbol2: err('symbol2'), left: err('left'),
        comparator: err('comparator'), right: err('right'), timeframe: err('timeframe'),
      },
      // One join for the whole strategy: every join control shows and sets the same value.
      joinOpts: (['AND', 'OR'] as Join[]).map(j => ({
        label: j,
        on: S.join === j,
        pick: () => touch({ join: j }),
      })),

      /* left operand */
      leftOpts: INDICATORS.map(x => x.label).concat(i === 0 ? [COMPARE_LABEL] : []),
      leftValue: isCmp ? COMPARE_LABEL : (leftSpec?.label ?? ''),
      onLeft: (label: string) => {
        if (label === COMPARE_LABEL) {
          if (i === 0) edit(x => pickCompare(x, 'TCS'))
          return
        }
        const spec = INDICATORS.find(x => x.label === label)
        if (spec) edit(x => pickLeft(x, spec.id, ref))
      },
      leftParams: left.params,
      leftLine: left.line,

      /* comparator */
      cmpOpts: cmpSpecs.map(x => x.label),
      cmpValue: cmpSpec.label,
      onCmp,
      cmpHint: cmpSpec.event ? COMPARATOR_HINT.event : COMPARATOR_HINT.state,
      lookback: c.kind === 'rule' && cmpSpec.pct ? field('lookback', 'Over', '', 'bars') : null,
      tolerance: c.kind === 'rule' && cmpSpec.tolerance ? field('tolerancePct', 'Within', '', '% of price') : null,

      /* right operand */
      rightOpts,
      rightValue,
      onRight: (label: string) => {
        if (label === FIXED_VALUE) return edit(x => pickRight(x, 'value', ref))
        const spec = INDICATORS.find(x => x.label === label)
        if (spec) edit(x => pickRight(x, spec.id, ref))
      },
      rightIsValue: valueField !== null,
      valueField,
      rightParams: right.params,
      rightLine: right.line,
      multiplier,

      /* compare mode */
      pct: isCmp ? field('pct', 'Percent move', '', '%') : null,

      /* timeframe */
      tfOpts: TIMEFRAMES.map(t => t.label),
      tfValue: TIMEFRAMES.find(t => t.id === c.timeframe)?.label ?? '',
      onTf: (label: string) => {
        const tf = TIMEFRAMES.find(t => t.label === label)?.id
        if (tf) edit(x => pickTimeframe(x, tf as Timeframe))
      },

      /* symbol search */
      onSymbol: (v: string) =>
        editForm(s => ({
          conds: s.conds.map((x, k) => (k === i ? setSymbol(x, 1, v) : x)),
          suggest: { i, field: 1 as const },
          actionSymbol: i === 0 ? v.toUpperCase() : s.actionSymbol,
        })),
      onSymbol2: (v: string) =>
        editForm(s => ({
          conds: s.conds.map((x, k) => (k === i ? setSymbol(x, 2, v) : x)),
          suggest: { i, field: 2 as const },
        })),
      focusSymbol: () => set({ suggest: { i, field: 1 } }),
      focusSymbol2: () => set({ suggest: { i, field: 2 } }),
      // Clicking away closes the suggestions. Delayed so a click on a
      // suggestion lands first, and only if focus didn't move to the other field.
      blurSymbol: (field: 1 | 2) => () =>
        setTimeout(
          () => set(s => (s.suggest?.i === i && s.suggest.field === field ? { suggest: null } : {})),
          150,
        ),
      showSuggest: !!q && !locked,
      /** What is typed in the stock field the picker is open for. */
      suggestQuery: String(typed),
      /** Puts a picked stock in that field (the picker only offers supported stocks as pickable). */
      pickSymbol: (sym: string) => setDraft(i, y => setSymbol(y, suggestField, sym)),
      remove: () =>
        editForm(s => ({
          conds: s.conds.filter((_, k) => k !== i),
          suggest: null,
        })),
    }
  })

  /* ── the selected strategy: spec, validation, lifecycle ── */
  const spec = useMemo(() => specFromForm(S, sel?.spec ?? defaultSpec()), [S, sel])
  const issues = useMemo(() => validateSpec(spec, INSTRUMENTS), [spec])
  const specErrors = errorsOf(issues)
  const specWarnings = warningsOf(issues)
  const strategyStatus = sel?.status ?? 'draft'
  const startCheck = sel ? canStartPaper(sel, INSTRUMENTS) : { ok: false, reason: 'No strategy selected.' }
  // Half-typed numbers in condition cards are not in the spec yet, so they block a run too.
  const canStart = startCheck.ok && condsValid
  const activateCheck = sel ? canActivate(sel, INSTRUMENTS) : { ok: false, reason: '' }
  const goLiveCheck = sel ? canGoLive(sel, INSTRUMENTS, { brokerReady: brokerReadyOf(S) }) : { ok: false, reason: '' }
  // Half-typed condition fields block going live too.
  const canGoLiveNow = goLiveCheck.ok && condsValid
  const paper = sel?.paper ?? null
  const specChanged = !!paper && paper.specHash !== specHash(spec)
  const paperProgress = paper
    ? {
        status: paper.status,
        daysDone: paper.tradingDaysCompleted,
        daysNeeded: requiredDays(paper),
        checks: paper.checks,
        signals: paper.signals,
        trades: paper.trades.length,
        text: `Paper run ${paper.status === 'complete' ? 'complete' : 'in progress'}: `
          + `day ${paper.tradingDaysCompleted} of ${requiredDays(paper)} · ${paper.checks} checks · `
          + `${paper.signals} signals · ${paper.rejections} rejections · ${paper.trades.length} trades`
          + (paper.position ? ` · holding ${paper.position.qty} × ${paper.position.symbol}` : ''),
      }
    : null
  const paperReport = paper && paper.status === 'complete' ? buildReport(paper) : null

  /* ── plain-English preview sentence ── */
  const previewParts: Pill[] = useMemo(
    () => strategySentence(spec).map(p => ({ t: shareGrammar(p.t), pill: p.pill && pills, text: !(p.pill && pills) })),
    [spec, pills],
  )

  /** Today's (or the last session's) 1-minute path as SVG points, with a marker at the run's latest entry. */
  const intraday = (sym: string, run: PaperRun | null) => {
    const bars = FEED.getBars(sym, '1m', 375, S.now)
    const day = bars.length ? istDayStart(bars[bars.length - 1].t) : 0
    const today = bars.filter(b => istDayStart(b.t) === day)
    const step = Math.max(1, Math.ceil(today.length / 48))
    const pts = today.filter((_, i) => i % step === 0 || i === today.length - 1)
    const vals = pts.map(b => b.c)
    const lo = Math.min(...vals)
    const hi = Math.max(...vals)
    const n = Math.max(1, pts.length - 1)
    const xy = pts.map((b, i) => [i * (400 / n), 150 - ((b.c - lo) / (hi - lo || 1)) * 130])
    const dayCurve = xy.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
    const entry = run?.position?.entryAt ?? run?.trades.at(-1)?.entryAt ?? null
    let ei = entry === null ? -1 : pts.findIndex(b => b.t >= entry)
    if (entry !== null && ei < 0 && istDayStart(entry) === day) ei = pts.length - 1
    const isToday = day === istDayStart(S.now)
    return {
      chartLabel: day ? `Sample prices · ${isToday ? 'today' : 'last session'} · ${istDay(day)} · 1-minute` : 'No price data',
      dayCurve,
      dayArea: pts.length ? '0,160 ' + dayCurve + ' 400,160' : '',
      execX: ei >= 0 ? xy[ei][0].toFixed(1) : '-40',
      execY: ei >= 0 ? xy[ei][1].toFixed(1) : '-40',
    }
  }

  /* ── audit: the ledger (decisions only, append-only, hash-chained) ── */
  type AuditRow = {
    key: string; at: number; ts: string; day: string; sym: string; signal: string
    decision: Decision; qty: string; tag: string; order: string; rationale: string
    mode: 'paper' | 'live'; strategy: string; seq: number; hash: string; entry: LedgerEntry
    /** 'server': from the DEMO_MODE server's ledger (runs against the simulated broker). */
    source: 'browser' | 'server'
  }
  const toRow = (source: AuditRow['source']) => (e: LedgerEntry): AuditRow => {
    const cut = e.reason.indexOf('. ')
    const decision = decisionOf(e.type)
    const isExit = e.type === 'exit' || e.type === 'manual_exit' || e.type === 'gap_exit'
    return {
      key: `${e.seq}`,
      at: e.ts,
      ts: `${istDay(e.ts)} · ${istClock(e.ts)}`,
      day: istDay(e.ts),
      sym: e.symbol,
      signal: shareGrammar(cut > 0 ? e.reason.slice(0, cut) : e.reason),
      decision,
      qty: e.qty === null ? '—' : String(e.qty),
      tag: isExit ? 'n/a' : e.type === 'fill' ? 'Simulated checks passed' : e.type === 'rejection' ? 'Rejected · no order' : '—',
      order: orderRef(e),
      rationale: shareGrammar(cut > 0 ? e.reason.slice(cut + 2) : ''),
      mode: e.mode,
      strategy: e.strategyName,
      seq: e.seq,
      hash: e.hash,
      entry: e,
      source,
    }
  }
  const auditAll: AuditRow[] = useMemo(() => [
    ...ledger.ledger.entries.map(toRow('browser')),
    ...serverLedger.entries.map(e => ({ ...toRow('server')(e), key: `s${e.seq}` })),
    // Newest first; the two chains interleave by time.
  ].sort((a, b) => b.at - a.at || b.seq - a.seq), [ledger.ledger.entries, serverLedger.entries])
  const f = S.filters
  const filtered = auditAll.filter(
    r =>
      (f.day === 'All dates' || r.day === f.day) &&
      (f.decision === 'All' || r.decision === f.decision) &&
      (f.mode === 'All' || r.mode === f.mode.toLowerCase()) &&
      (f.symbol === 'All' || r.sym === f.symbol),
  )
  const rows = filtered.map((r, i) => ({
    key: r.key, ts: r.ts, sym: r.sym, signal: r.signal, qty: r.qty, tag: r.tag,
    mode: r.mode === 'paper' ? 'Paper' : 'Live',
    decision: r.decision,
    bg: i % 2 === 1 ? '#fbfaf6' : '#fffefb',
    accent: r.decision === 'Rejected' ? '#d8a596' : 'transparent',
    tsDate: r.ts.split(' · ')[0],
    tsTime: r.ts.split(' · ')[1] || '',
    hasOrder: !!r.order,
    order: r.order || '—',
    executed: r.decision === 'Executed',
    rejected: r.decision === 'Rejected',
    rationale: r.rationale,
    open: S.openRow === r.key,
    toggle: () => set(s => ({ openRow: s.openRow === r.key ? null : r.key })),
    meta: [
      { k: 'Seq', v: `#${r.seq}` },
      { k: 'Mode', v: r.source === 'server' ? `DEMO run on the simulated broker (${r.mode === 'live' ? 'orders sent to it' : 'dry run'})` : r.mode === 'paper' ? 'Paper run' : 'Live (simulated fills)' },
      { k: 'Ledger', v: r.source === 'server' ? 'Server ledger (DEMO_MODE), chain re-verified in this browser' : 'This browser\'s ledger' },
      { k: 'Strategy', v: r.strategy },
      { k: 'Decision', v: r.decision },
      { k: 'Order ref (simulated)', v: r.order || 'none — no order' },
      { k: 'Hash', v: r.hash === 'unchained' ? 'unchained' : r.hash.slice(0, 16) + '…' },
    ],
  }))
  const auditDays = Array.from(new Set(auditAll.map(r => r.day)))
  const integrity = ledger.status === null
    ? 'Ledger integrity: checking…'
    : ledger.status.state === 'verified'
      ? 'Ledger integrity: verified'
      : ledger.status.state === 'broken'
        ? `Ledger integrity: broken at #${ledger.status.at}`
        : 'Ledger integrity: unchained (this browser has no SHA-256), so tampering can\'t be detected'
  const serverIntegrity = serverLedger.status === null
    ? null
    : serverLedger.status.state === 'verified'
      ? `Server ledger (DEMO): verified, ${serverLedger.entries.length} entries`
      : serverLedger.status.state === 'broken'
        ? `Server ledger (DEMO): broken at #${serverLedger.status.at}`
        : 'Server ledger (DEMO): unchained'
  const storageError = saveFailed || ledger.saveFailed
    ? 'This browser refused to save your latest changes (storage may be full or blocked). They are kept only until you close the tab.'
    : ''

  const mkOpts = (grp: 'day' | 'decision' | 'mode' | 'symbol', list: string[]) =>
    list.map(v => ({
      label: v,
      on: f[grp] === v,
      pick: () => set(s => ({ filters: { ...s.filters, [grp]: v }, openRow: null })),
    }))

  /* ── live monitor: strategies with a paper or live run ── */
  const monitorable = monitorableOf(S)
  const selectedSt = monitorable.find(m => m.id === monitorTarget(S)) ?? null
  const selRun = selectedSt ? runOf(selectedSt) : null
  const isRunning = (st: Strategy) => st.status === 'paper_running' || st.status === 'live'

  const monitorTabs = monitorable.map(m => ({
    id: m.id,
    name: displayName(m),
    sym: m.spec.action.symbol,
    on: m.id === selectedSt?.id,
    running: isRunning(m),
    draft: m.status === 'paper_complete',
    statusLabel: statusLabelOf(m),
    mode: m.status === 'live' || m.status === 'paused' ? 'live' as const : 'paper' as const,
    pick: () => set({ monitorId: m.id, notifOpen: false }),
  }))

  const feed = (selRun?.events ?? [])
    .slice(-FEED_SHOWN)
    .map(e => ({
      time: istClock(e.at),
      tag: EVENT_TAG[e.kind],
      title: shareGrammar(e.title),
      body: shareGrammar(e.detail),
      isReject: e.kind === 'reject',
    }))
    .reverse()

  const pos = selRun?.position ?? null
  const selSym = selectedSt?.spec.action.symbol ?? 'RELIANCE'
  const ltp = lastPrice(selSym, S.now)
  const realised = runPnl(selRun)
  const unrealised = pos ? (pos.side === 'BUY' ? ltp - pos.entryPrice : pos.entryPrice - ltp) * pos.qty : 0
  const pnl = Math.round(realised + unrealised)
  const signedInr = (v: number) => (Math.round(v) >= 0 ? '+' : '−') + inr(Math.abs(Math.round(v)))
  const marketOpen = isMarketOpen(S.now)
  const nextOpen = nextMarketOpen(S.now)
  const lastScan = selRun ? [...selRun.events].reverse().find(e => e.kind === 'scan') : undefined

  const liveCount = S.strategies.filter(st => st.status === 'live').length

  /* ── strategies overview ── */
  const sparkFor = useCallback((sym: string, now: number) => {
    const bars = FEED.getBars(sym, '15m', 23, now)
    if (bars.length < 2) return ''
    const lo = Math.min(...bars.map(b => b.c))
    const hi = Math.max(...bars.map(b => b.c))
    return bars
      .map((b, k) => `${(k * (120 / (bars.length - 1))).toFixed(1)},${(36 - ((b.c - lo) / (hi - lo || 1)) * 32).toFixed(1)}`)
      .join(' ')
  }, [])
  // Sparks only need refreshing every 15 simulated minutes.
  const sparkClock = Math.floor(S.now / 900_000) * 900_000
  const strats = S.strategies.filter(st => isListed(st, S.unsaved)).map(st => {
    const status = st.status
    const outdated = outdatedPaper(st)
    const run = runOf(st)
    const net = Math.round(runPnl(run))
    const pnlLabel = st.status === 'live' || st.status === 'paused'
      ? 'Net P&L · live, simulated fills'
      : st.status === 'paper_running' && st.paper
        ? `Paper run · day ${st.paper.tradingDaysCompleted} of ${requiredDays(st.paper)}`
        : st.status === 'paper_complete' ? 'Paper run net P&L'
          : outdated ? 'Paper run (outdated) net P&L' : 'Not run yet'
    return {
      id: st.id,
      name: displayName(st),
      renaming: S.renaming === st.id,
      nameDraft: st.name,
      startRename: () => set({ renaming: st.id }),
      onRename: (v: string) =>
        set(s => ({
          strategies: s.strategies.map(x => (x.id === st.id ? renameStrategy(x, v, Date.now()) : x)),
          unsaved: renameSaved(s.unsaved, st.id, v, Date.now()),
        })),
      commitRename: () => set({ renaming: null }),
      pnl: (net >= 0 ? '+' : '−') + inr(Math.abs(net)), up: net >= 0, down: net < 0,
      pnlLabel: run ? `${pnlLabel} · sample prices` : pnlLabel,
      sparkLabel: 'Sample price path, not real market data',
      isActive: status === 'live', isPaused: status === 'paused',
      isDraft: status !== 'live' && status !== 'paused',
      statusLabel: statusLabelOf(st),
      sentence: strategySentence(st.spec).map(p => ({ t: shareGrammar(p.t), pill: p.pill && pills, text: !(p.pill && pills) })),
      spark: sparkFor(st.spec.action.symbol, sparkClock),
      open: () =>
        set(s => (st.status === 'live' || st.status === 'paused'
          ? { ...CLOSE_OVERLAYS, screen: 'monitor' as const, monitorId: st.id }
          : { ...CLOSE_OVERLAYS, screen: 'builder' as const, ...openStrategy(s, st.id) })),
    }
  })
  const liveRuns = S.strategies.filter(st => st.status === 'live' || st.status === 'paused').map(st => st.live)
  const liveTrades = liveRuns.flatMap(r => r?.trades ?? [])
  const liveNet = Math.round(liveTrades.reduce((a, t) => a + t.netPnl, 0))

  /* ── notifications ── */
  const fromLedger = notificationsFrom(ledger.ledger.entries, S.readAt)
    .filter(n => (n.tag === 'Rejected' ? S.prefs.reject : n.tag === 'Executed' || n.tag === 'Exit' ? S.prefs.exec
      : n.tag === 'Paused' || n.tag === 'Gap' ? S.prefs.pause : true))
    .map(n => ({
    key: n.key, time: `${istDay(n.at)} · ${istClock(n.at)}`, tag: n.tag, title: shareGrammar(n.title), body: shareGrammar(n.body),
    unread: n.unread, action: true, actionLabel: n.goTo === 'audit' ? 'View in audit log' : 'Open monitor',
    onAction: () => set({ ...CLOSE_OVERLAYS, screen: n.goTo }),
  }))
  const brokerNotif = S.connLost === true && S.prefs.pause ? [{
    key: 'broker-lost', time: 'Now', tag: 'Broker', title: 'Broker disconnected',
    body: 'Live strategies were paused and nothing can trade until you connect a broker again.',
    unread: true, action: true, actionLabel: 'Connect a broker',
    onAction: () => set({ ...CLOSE_OVERLAYS, stage: 'broker', brokerStep: 'select', brokerPick: null }),
  }] : []
  const notifs = [...brokerNotif, ...fromLedger]
  const unread = notifs.filter(n => n.unread).length
  const noNotifs = notifs.length === 0

  /* ── signup password strength ── */
  const pw = S.suPw || ''
  let score = 0
  if (pw.length >= 6) score = 1
  if (pw.length >= 9 && /[0-9]/.test(pw)) score = 2
  if (pw.length >= 11 && /[0-9]/.test(pw) && /[^a-zA-Z0-9]/.test(pw)) score = 3
  const pwLabel = pw.length === 0 ? '—' : ['Weak', 'Weak', 'Fair', 'Strong'][score]
  const pwHint =
    pw.length === 0
      ? 'At least 11 characters, with a number and a symbol, reaches Strong.'
      : score === 3
        ? 'Strong. Good to go.'
        : score === 2
          ? 'Fair. Add a symbol to reach Strong.'
          : 'Add length and a number to strengthen it.'

  const stage = S.stage
  const inApp = stage === 'app'
  const connDown = S.connLost === null ? props.connectionLost === true : S.connLost
  const initials = (S.profileName || 'NT')
    .split(' ')
    .map(x => x.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const brokerShown = S.brokerPick || S.brokerName
  const connectedAtText = S.brokerConnectedAt !== null
    ? `${istDay(S.brokerConnectedAt)} · ${istClock(S.brokerConnectedAt)} IST`
    : '—'
  // Only what this browser knows: there is no broker API yet, so nothing else is shown as verified.
  const connSummary = [
    { label: 'Broker', value: `${brokerShown} · simulated link` },
    { label: 'Linked at', value: S.connLost === true ? 'Disconnected' : connectedAtText },
    { label: 'Static IP whitelist', value: STATIC_IP_TEXT },
    { label: 'Two-factor authentication', value: 'Not checked (no broker API yet)' },
  ]

  /**
   * DEMO_MODE: adds the demo's sample strategies (GET /demo/strategies) to
   * the signed-in user's list, once each (by id). They arrive as ordinary
   * drafts, shape-checked like anything loaded from storage.
   */
  const importDemoStrategies = useCallback((list: unknown[]) => {
    setRaw(s => {
      if (!s.owner) return s
      const parsed = list.map(v => parseStrategy(v)).filter((x): x is Strategy => x !== null)
      const byId = new Map(parsed.map(x => [x.id, x]))
      // Samples imported earlier under their old "DEMO · …" name take the current name (a name the user chose is kept).
      let renamed = false
      const strategies = s.strategies.map(x => {
        const v = byId.get(x.id)
        if (!v || !x.name.startsWith('DEMO · ') || x.name === v.name) return x
        renamed = true
        return { ...x, name: v.name }
      })
      const have = new Set(strategies.map(x => x.id))
      const add = parsed.filter(x => !have.has(x.id))
      return add.length || renamed ? { ...s, strategies: [...strategies, ...add] } : s
    })
  }, [])

  return {
    props, state: S, set, touch, importDemoStrategies,

    /* nav + chrome */
    navItems: ([
      ['strategies', 'Strategies'],
      ['builder', 'Strategy Builder'],
      ['monitor', 'Live Monitor'],
      ['audit', 'Audit Log'],
    ] as [Screen, string][]).map(([k, l]) => ({
      label: l, active: S.screen === k, go: go(k),
    })),
    brokerMasked: `${S.brokerName} · simulated`,
    showChrome: stage === 'app',
    isBuilder: inApp && S.screen === 'builder',
    isMonitor: inApp && S.screen === 'monitor',
    isAudit: inApp && S.screen === 'audit',
    isStrategies: inApp && S.screen === 'strategies',
    isSettings: inApp && S.screen === 'settings',
    goBuilder: go('builder'), goMonitor: go('monitor'), goAudit: go('audit'),
    goStrategies: go('strategies'),
    openBuilderInMonitor: () =>
      set(s => ({ ...CLOSE_OVERLAYS, screen: 'monitor', monitorId: s.selectedId })),
    /** "New strategy": creates a fresh draft and opens it. */
    newStrategy: () => set(s => ({ ...CLOSE_OVERLAYS, screen: 'builder' as const, stage: 'app' as const, ...newDraft(s) })),
    /** Settings' back link: the screen the user came from. */
    backLabel: SCREEN_LABEL[S.backTo === 'settings' ? 'strategies' : S.backTo],
    goBack: go(S.backTo === 'settings' ? 'strategies' : S.backTo),
    ghost,

    isAuth: stage === 'signup' || stage === 'login',
    isSignup: stage === 'signup',
    isLogin: stage === 'login',
    isBrokerSelect: stage === 'broker' && S.brokerStep === 'select',
    isOauth: stage === 'broker' && S.brokerStep === 'oauth',
    isBrokerDone: stage === 'broker' && S.brokerStep === 'done',

    brokerOk: !connDown, brokerDown: connDown,
    goSettings: go('settings'),
    isSettingsScreen: S.screen === 'settings',
    goBrokerFlow: () =>
      set({ ...CLOSE_OVERLAYS, stage: 'broker', brokerStep: 'select', brokerPick: null }),
    initials,
    signedIn: S.signedIn,
    brokerLinked: S.brokerLinked,
    logout: () => signOut('login'),
    menuOpen: S.menuOpen,
    toggleMenu: () => set(s => ({ menuOpen: !s.menuOpen, notifOpen: false })),
    closeOverlays: () => set({ notifOpen: false, menuOpen: false }),
    notifOpen: S.notifOpen, notifs, unreadCount: unread, hasUnread: unread > 0,
    toggleNotif: () => set(s => ({ notifOpen: !s.notifOpen, menuOpen: false })),
    /** Saved per user, so read notifications stay read after a reload. */
    markRead: () => {
      if (S.owner) setSaveFailed(!saveNotifReadAt(S.owner, S.now))
      set({ readAt: S.now })
    },
    noNotifs,
    connLost: connDown,
    /** Reconnecting means connecting a broker again (the broker flow). */
    reconnect: () => set({ ...CLOSE_OVERLAYS, stage: 'broker', brokerStep: 'select', brokerPick: null }),

    /* auth */
    pwBars: [0, 1, 2].map(i => ({ filled: i < score })),
    pwLabel, pwHint,
    pwMismatch: S.suPw2.length > 0 && S.suPw2 !== S.suPw,
    authError: S.authError,
    submitSignup: () => {
      const email = S.suEmail.trim()
      const error = !EMAIL_RE.test(email)
        ? 'Enter a valid email address.'
        : S.suPw.length < 6
          ? 'Choose a password of at least 6 characters.'
          : S.suPw2 !== S.suPw
            ? 'The two passwords don\'t match.'
            : ''
      if (error) return set({ authError: error })
      const name = S.suName.trim() || nameFromEmail(email)
      saveSession({ name, email, broker: null })
      // The sign-up form shouldn't come back on Back once the account exists.
      replaceNext.current = true
      // New accounts still have to connect a broker — step 2 of 2 by design.
      set({
        ...CLOSE_OVERLAYS, ...signedInAs(email, S.now), stage: 'broker', brokerStep: 'select', brokerPick: null,
        signedIn: true, brokerLinked: false,
        profileName: name, profileEmail: email, suPw: '', suPw2: '',
      })
    },
    goLogin: () => set({ ...CLOSE_OVERLAYS, stage: 'login' }),
    goSignup: () => set({ ...CLOSE_OVERLAYS, stage: 'signup' }),
    forgotNote: S.forgotNote,
    forgotPassword: () => set({ forgotNote: true }),
    submitLogin: () => {
      const email = S.liEmail.trim()
      const error = !EMAIL_RE.test(email)
        ? 'Enter the email address you signed up with.'
        : !S.liPw
          ? 'Enter your password.'
          : ''
      if (error) return set({ authError: error })
      const name = nameFromEmail(email)
      // Returning users already connected a broker, so go straight to the app.
      const connectedAt = Date.now()
      saveSession({ name, email, broker: S.brokerName, connectedAt })
      replaceNext.current = true
      set({
        ...CLOSE_OVERLAYS, ...signedInAs(email, S.now), stage: 'app', screen: 'strategies', brokerConnectedAt: connectedAt,
        signedIn: true, brokerLinked: true, profileName: name, profileEmail: email, liPw: '',
      })
    },

    /* broker connect */
    brokerPick: S.brokerPick || 'your broker',
    oauthUrl:
      'https://' + String(S.brokerPick || 'broker').toLowerCase() + '.com/connect/login?api_key=nct_live',
    startOauth: () => set({ ...CLOSE_OVERLAYS, brokerStep: 'oauth' }),
    backToBrokers: () => set({ ...CLOSE_OVERLAYS, brokerStep: 'select', oPw: '', oTotp: '' }),
    /** Leaves the broker flow for the app without changing the connected broker. */
    cancelBrokerFlow: () =>
      set({ ...CLOSE_OVERLAYS, stage: 'app', screen: 'settings', brokerPick: null }),
    finishOauth: () => {
      const error = !S.oClient.trim()
        ? 'Enter your client ID.'
        : !S.oPw
          ? 'Enter your broker password.'
          : !/^\d{6}$/.test(S.oTotp.trim())
            ? 'The TOTP code is the 6 digits from your authenticator app.'
            : ''
      if (error) return set({ authError: error })
      const broker = S.brokerPick || S.brokerName
      const connectedAt = Date.now()
      saveSession({ name: S.profileName, email: S.profileEmail, broker, connectionLost: false, connectedAt })
      // Back from "Connected" shouldn't land on the broker's login form again.
      replaceNext.current = true
      set({
        ...CLOSE_OVERLAYS, brokerStep: 'done', brokerName: broker, brokerLinked: true, brokerConnectedAt: connectedAt,
        connLost: false, oPw: '', oTotp: '',
      })
    },
    /** The server connection step: link the account to the NoCodeTrader server (or simulated data) and open the app. */
    linkServer: () => {
      const connectedAt = Date.now()
      saveSession({ name: S.profileName, email: S.profileEmail, broker: SERVER_LINK, connectionLost: false, connectedAt })
      replaceNext.current = true
      set({
        ...CLOSE_OVERLAYS, stage: 'app', screen: 'strategies', brokerName: SERVER_LINK, brokerPick: null,
        brokerLinked: true, brokerConnectedAt: connectedAt, connLost: false,
      })
    },
    enterApp: () => {
      replaceNext.current = true
      set({ ...CLOSE_OVERLAYS, stage: 'app', screen: 'strategies' })
    },
    connSummary,

    /* strategies overview */
    loadNote: S.loadNote,
    dismissLoadNote: () => set({ loadNote: '' }),
    strats, hasStrats: strats.length > 0, noStrats: strats.length === 0,
    activeCount: strats.filter(t => t.isActive).length,
    aggStats: [
      { label: 'Live net P&L (simulated fills)', value: (liveNet >= 0 ? '+' : '−') + inr(Math.abs(liveNet)), neutral: liveNet === 0, pos: liveNet > 0 },
      { label: 'Live trades', value: String(liveTrades.length), neutral: true, pos: false },
      {
        label: 'Live win rate',
        value: liveTrades.length ? `${Math.round((liveTrades.filter(t => t.netPnl > 0).length / liveTrades.length) * 100)}%` : '—',
        neutral: true, pos: false,
      },
    ].map(s => ({
      ...s, ghost,
      ghostChar: String(s.value).replace(/[^0-9]/g, '').charAt(0) || '0',
    })),

    /* settings */
    notifPrefs: ([
      { k: 'exec', label: 'Trade executed', note: 'Every simulated fill and exit, with quantity and price.' },
      { k: 'reject', label: 'Signal rejected', note: 'Risk-ceiling breaches, window blocks, insufficient capital.' },
      { k: 'pause', label: 'Strategy paused or interrupted', note: 'Pauses, app-closed gaps and a broker disconnect.' },
    ] as const).map(p => ({
      label: p.label, note: p.note, on: !!S.prefs[p.k],
      toggle: () => set(s => ({ prefs: { ...s.prefs, [p.k]: !s.prefs[p.k] } })),
    })),
    disconnectIdle: S.disconnect === 'idle',
    disconnectAsking: S.disconnect === 'asking',
    askDisconnect: () => set({ disconnect: 'asking' }),
    cancelDisconnect: () => set({ disconnect: 'idle' }),
    /** Disconnects the broker for good (saved in the session) and pauses every live strategy. */
    confirmDisconnect: () => {
      saveSession(sessionOf(S, { broker: null, connectionLost: true }))
      setRaw(s => ({ ...pauseAllLive(s), disconnect: 'idle', connLost: true }))
    },
    /** Pauses every live strategy (a real pause each, so it survives a refresh); resume them one by one. */
    deactivateAll: () => setRaw(pauseAllLive),
    deactivateLabel: liveCount > 0 ? `Deactivate all (${liveCount} live)` : 'Nothing is live',
    canDeactivate: liveCount > 0,
    deleteArmed: S.deleteText.trim().toUpperCase() === 'DELETE',
    doDelete: () => signOut('signup', true),

    /* profile + password (demo: kept in memory and the local session only) */
    profileEditing: S.profileEditing,
    profileDraft: S.profileDraft,
    profileError:
      S.profileEditing && !EMAIL_RE.test(S.profileDraft.email.trim()) ? 'Enter a valid email address.' : '',
    startEditProfile: () =>
      set(s => ({ profileEditing: true, profileDraft: { name: s.profileName, email: s.profileEmail } })),
    onProfileDraft: (k: 'name' | 'email', v: string) =>
      set(s => ({ profileDraft: { ...s.profileDraft, [k]: v } })),
    cancelEditProfile: () => set({ profileEditing: false }),
    saveProfile: () => {
      const email = S.profileDraft.email.trim()
      if (!EMAIL_RE.test(email)) return
      const name = S.profileDraft.name.trim() || nameFromEmail(email)
      saveSession(sessionOf(S, { name, email }))
      // A new email is a new store key: move this user's data with it.
      const owner = latest.current.owner
      const moved = owner !== null && normEmail(owner) !== normEmail(email)
      if (moved) {
        flushSave()
        moveUserData(owner, email)
        latest.current = { ...latest.current, owner: email }
      }
      set({ profileEditing: false, profileName: name, profileEmail: email, ...(moved ? { owner: email } : null) })
    },
    pwOpen: S.pwOpen,
    pwMsg: S.pwMsg,
    togglePwForm: () =>
      set(s => ({ pwOpen: !s.pwOpen, pwCur: '', pwNew: '', pwNew2: '', pwMsg: null })),
    savePassword: () =>
      set(s => {
        const text = !s.pwCur
          ? 'Enter your current password.'
          : s.pwNew.length < 6
            ? 'The new password needs at least 6 characters.'
            : s.pwNew !== s.pwNew2
              ? 'The new passwords don\'t match.'
              : ''
        if (text) return { pwMsg: { ok: false, text } }
        return {
          pwOpen: false, pwCur: '', pwNew: '', pwNew2: '',
          pwMsg: { ok: true, text: 'Password updated. (Demo: no account server stores it yet.)' },
        }
      }),

    /* builder */
    // Naming is metadata: allowed in any status and not part of the spec hash.
    strategyName: sel?.name ?? '',
    strategyNamePlaceholder: sel ? displayName({ name: '', spec }) : 'Untitled strategy',
    strategyDisplayName: sel ? displayName(sel) : 'Untitled strategy',
    saveState: saveStateOf(selectedOf(S), S.unsaved),
    saveText: (() => {
      const st = saveStateOf(selectedOf(S), S.unsaved)
      if (st !== 'saved') return SAVE_TEXT[st]
      return S.savedFlash !== null && S.savedFlash === S.selectedId ? SAVE_TEXT.saved : ''
    })(),
    saveDraft: () => set(saveDraftOf),
    /** Section 1: the strategy's stock; conditions on the old stock (or none) follow it. */
    pickStock: (sym: string) => editForm(s => ({
      actionSymbol: sym, suggest: null,
      conds: s.conds.map((d, i) => (!d.cond.symbol || d.cond.symbol === s.actionSymbol || (i === 0 && !s.actionSymbol) ? setSymbol(d, 1, sym) : d)),
    })),
    openInBuilder: (id: string) => set(s => ({ ...CLOSE_OVERLAYS, screen: 'builder' as const, ...openStrategy(s, id) })),
    onStrategyName: (v: string) =>
      set(s => {
        const st = selectedOf(s)
        if (!st) return {}
        const renamed = renameStrategy(st, v, Date.now())
        // On a draft the name is part of what Save draft saves; otherwise it is saved at once.
        return {
          strategies: s.strategies.map(x => (x.id === st.id ? renamed : x)),
          ...(st.status === 'draft' ? { unsaved: noteEdit(s.unsaved, st), savedFlash: null } : null),
        }
      }),
    conds, condCount: S.conds.length,
    canAddCond: S.conds.length < 3 && !locked,
    addCond: () =>
      editForm(s => s.conds.length >= 3 ? {} : ({
        conds: s.conds.concat([draftOf({
          ...defaultCondition(s.conds[0]?.cond.symbol || s.actionSymbol, 'rsi', refPriceOf(s.conds[0]?.cond.symbol || s.actionSymbol)),
          right: { kind: 'value', value: 32 },
        })]),
      })),
    toggleTime: () => touch({ timeOn: !S.timeOn }),
    locked,
    dayOpts: FORM_DAYS.map(d => ({
      label: d,
      on: !!S.days[d],
      toggle: () => editForm(s => ({ days: { ...s.days, [d]: !s.days[d] } })),
    })),
    sideOpts: (['BUY', 'SELL'] as const).map(v => ({
      label: v === 'BUY' ? 'BUY' : 'SHORT-SELL (intraday)', on: S.side === v, pick: () => touch({ side: v }),
    })),
    sizeOpts: ([
      { k: 'fixed', l: 'Fixed quantity' },
      { k: 'auto', l: 'Auto-size' },
    ] as const).map(o => ({
      label: o.l, on: S.sizing === o.k, pick: () => touch({ sizing: o.k }),
    })),
    isAuto: S.sizing === 'auto', isFixed: S.sizing === 'fixed',
    exitBtnLabel: S.exitOpen ? '– Hide exit rules' : '+ Add exit rule',
    // Showing or hiding the panel never changes the spec; only the toggles do.
    toggleExit: () => set(s => ({ exitOpen: !s.exitOpen })),
    exitRows: [
      {
        label: 'Take profit at', on: S.tpOn, value: S.tp,
        offNote: 'No profit target — the position runs until your exit condition or square-off.',
        toggle: () => touch({ tpOn: !S.tpOn }),
        onChange: (v: string) => touch({ tp: v }),
      },
      {
        label: 'Stop loss at', on: S.slOn, value: S.sl,
        offNote: 'No stop order. Your per-trade maximum still applies at entry.',
        toggle: () => touch({ slOn: !S.slOn }),
        onChange: (v: string) => touch({ sl: v }),
      },
    ],
    riskText: numIN(S.risk, 0, 0),
    /** Applies typed risk text if it is acceptable; otherwise leaves the risk unchanged and says why. */
    onRisk: (v: string): RiskInput => {
      const r = riskInput(v, spec.paperCapital)
      if (r.ok) touch({ risk: r.risk })
      return r
    },
    riskPresets: [1000, 2500, 5000, 10000, 25000].map(v => ({
      label: inr(v),
      on: S.risk === v,
      pick: () => touch({ risk: v }),
    })),
    riskPctNote: ((S.risk / spec.paperCapital) * 100).toFixed(1) + '%',
    paperCapitalText: rupees(spec.paperCapital),
    compliance: [
      // The Builder shows the server's status here (brokerPill); this text is only the fallback.
      { label: 'Broker account', value: connDown ? 'Disconnected' : 'Dhan, through the NoCodeTrader server', ok: !connDown },
      { label: 'Static IP whitelist', value: STATIC_IP_TEXT, ok: false },
      { label: 'Two-factor authentication', value: 'Simulated in paper and live runs', ok: false },
      { label: 'Algo-ID', value: sel?.algoId || 'issued on activation (n/a in paper runs)', ok: !!sel?.algoId },
    ],
    previewParts,

    /* lifecycle */
    strategyStatus,
    isDraft: strategyStatus === 'draft',
    isPaperRunning: strategyStatus === 'paper_running',
    isPaperComplete: strategyStatus === 'paper_complete',
    isLive: strategyStatus === 'live',
    isPaused: strategyStatus === 'paused',
    isLocked: sel ? isLocked(sel) : false,
    stateNote: {
      draft: 'Draft. Run it on paper for 3 trading days first, or go live directly with real orders (one or the other, never both).',
      paper_running: 'Paper run in progress. Fields are locked until it finishes or you stop it.',
      paper_complete: 'Paper run complete. Review the report, then activate.',
      live: 'Live. Fields are locked while the strategy is running.',
      paused: 'Paused. Resume it from the Live Monitor.',
    }[strategyStatus],
    /** Validation of the whole strategy: errors block a paper run, warnings explain behaviour. */
    /** The strategy as the form currently describes it (what a server run would use). */
    spec,
    issues: { errors: specErrors, warnings: specWarnings },
    canStartPaper: canStart,
    startPaperReason: canStart ? '' : !condsValid ? 'Fix the highlighted condition fields first.' : startCheck.reason,
    startPaper: () => act(S.selectedId, { type: 'start_paper' }),
    stopPaper: () => act(S.selectedId, { type: 'stop_paper' }),
    canActivate: activateCheck.ok,
    activateReason: activateCheck.reason,
    activate: () => {
      act(S.selectedId, { type: 'activate' })
      set(s => (selectedOf(s)?.status === 'live' ? { monitorId: s.selectedId, suggest: null } : {}))
    },
    /** Go live directly, skipping the paper run: shown on drafts (and, disabled, during a paper run). */
    showGoLive: strategyStatus === 'draft' || strategyStatus === 'paper_running',
    canGoLive: canGoLiveNow,
    goLiveReason: canGoLiveNow ? '' : goLiveCheck.ok ? 'Fix the highlighted condition fields first.' : goLiveCheck.reason,
    confirmingGoLive: S.confirmGoLive && canGoLiveNow,
    askGoLive: () => set({ confirmGoLive: true }),
    cancelGoLive: () => set({ confirmGoLive: false }),
    goLive: () => {
      act(S.selectedId, { type: 'go_live' })
      set(s => (selectedOf(s)?.status === 'live' ? { monitorId: s.selectedId, suggest: null } : {}))
    },
    edit: () => act(S.selectedId, { type: 'edit' }),
    /** The spec differs from the one the kept paper run tested. */
    stale: specChanged && strategyStatus === 'draft',
    paperProgress,
    paperReport,
    runNote: RUN_NOTE,
    notice: S.notice,

    /* monitor */
    monEmpty: monitorable.length === 0, monLive: monitorable.length > 0,
    startDemo: go('strategies'),
    monitorTabs,
    hasMultipleStrategies: monitorTabs.length > 1,
    selectedStrategy: selectedSt ? displayName(selectedSt) : '',
    selectedIsBuilder: !!selectedSt,
    selectedMode: selectedSt?.status === 'live' || selectedSt?.status === 'paused' ? 'live' : 'paper',
    running: selectedSt ? isRunning(selectedSt) : false,
    /** Pause/resume applies to live strategies only; a paper run is stopped from the builder. */
    canPause: selectedSt?.status === 'live' || selectedSt?.status === 'paused',
    togglePause: () => {
      if (!selectedSt) return
      if (selectedSt.status === 'live') act(selectedSt.id, { type: 'pause' })
      else if (selectedSt.status === 'paused') act(selectedSt.id, { type: 'resume' })
    },
    openSelectedInBuilder: () =>
      set(s => (selectedSt ? { ...CLOSE_OVERLAYS, screen: 'builder' as const, ...openStrategy(s, selectedSt.id) } : {})),
    monitorSentence: selectedSt
      ? strategySentence(selectedSt.spec).map(p => ({ t: shareGrammar(p.t), pill: p.pill && pills, text: !(p.pill && pills) }))
      : [],
    monitorName: selectedSt ? displayName(selectedSt) : '',
    lastCheck: lastScan ? istClock(lastScan.at) : '—',
    algoIdDisplay: selectedSt?.algoId ?? 'n/a (paper)',
    feed, feedCount: feed.length,
    posSymbol: selSym,
    posQty: pos ? String(pos.qty) : '0',
    posSide: pos ? `${pos.side === 'BUY' ? 'Long' : 'Short'} · intraday` : 'Flat',
    selectedStatus: selectedSt ? statusLabelOf(selectedSt) : '',
    realisedText: signedInr(realised),
    unrealisedText: pos ? signedInr(unrealised) : '—',
    marketText: marketOpen
      ? 'Market open'
      : `Market closed · opens ${istDay(nextOpen)}, ${istClock(nextOpen)} IST`,
    marketOpen,
    posAvg: pos ? rupees(pos.entryPrice) : '—',
    posLtp: rupees(ltp),
    samplePricesNote: SAMPLE_PRICES_NOTE,
    pnlText: (pnl >= 0 ? '+' : '−') + inr(Math.abs(pnl)),
    pnlUp: pnl >= 0, pnlDown: pnl < 0,
    ...intraday(selSym, selRun),

    /* audit */
    auditEmpty: auditAll.length === 0,
    auditFull: auditAll.length > 0,
    totalRecords: auditAll.length, shownCount: rows.length, noRows: rows.length === 0,
    hasRows: rows.length > 0,
    cols: ['Timestamp', 'Mode', 'Symbol', 'Event', 'Decision', 'Qty', 'Checks', 'Order ref (simulated)']
      .map(l => ({ label: l, num: l === 'Qty' })),
    integrity: serverIntegrity ? `${integrity} · ${serverIntegrity}` : integrity,
    integrityBroken: ledger.status?.state === 'broken' || serverLedger.status?.state === 'broken',
    ledgerRecovered: ledger.ledger.recovered === true,
    storageError,
    rows,
    filterGroups: [
      { label: 'Date range', opts: mkOpts('day', ['All dates'].concat(auditDays)) },
      { label: 'Decision', opts: mkOpts('decision', ['All', 'Executed', 'Rejected', 'Logged']) },
      { label: 'Mode', opts: mkOpts('mode', ['All', 'Paper', 'Live']) },
      { label: 'Stock symbol', opts: mkOpts('symbol', ['All'].concat(INSTRUMENTS.map(x => x.symbol))) },
    ],
    clearFilters: () =>
      set({ filters: { day: 'All dates', decision: 'All', mode: 'All', symbol: 'All' }, openRow: null }),
    densityOpts: ([
      { k: 'list', l: 'List' },
      { k: 'grid', l: 'Grid' },
    ] as const).map(o => ({ label: o.l, on: S.density === o.k, pick: () => set({ density: o.k }) })),
    isList: S.density === 'list', isGrid: S.density === 'grid',
    exportLabel: S.exported ? 'Exported' : 'Export CSV',
    exportCsv: () => {
      // Oldest first, as the chain runs.
      const csv = ledgerCsv(filtered.map(r => r.entry).reverse())
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'nocodetrader-audit-log.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      set({ exported: true })
    },
  }
}

export type App = ReturnType<typeof useApp>
