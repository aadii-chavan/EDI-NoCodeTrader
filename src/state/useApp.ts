import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AUDIT, DAYS, FEED_LENGTH, NOTIFS, STRATS, SYMS, feedFor } from '../data/mock'
import { inr, priceOf, rng } from '../lib/format'
import { clearSession, loadSession, nameFromEmail, saveSession } from '../lib/session'
import { makeBacktest } from './backtest'
import {
  COMPARATOR_HINT, INDICATORS, TIMEFRAMES, comparatorSpec, conditionsSentence, defaultCondition,
  indicatorSpec, rightIndicatorsFor, timeframePhrase, triggerLabel, valueKindOf,
} from './conditions'
import type { Comparator, Join, Operand, Timeframe } from './conditions'
import {
  comparatorOptions, draftIssues, draftOf, fieldText, pickCompare, pickComparator, pickLeft,
  pickLine, pickRight, pickTimeframe, setNumber, setSymbol,
} from './condEdit'
import { SCREEN_LABEL, guardRoute, hashToRoute, routeToHash, titleFor } from './route'
import type { Route } from './route'
import type { AppProps, AppState, CondDraft, Pill, Screen } from './types'

/** Good enough for a demo form: something@something.something */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Cadence of the simulated market clock. */
const TICK_MS = 1400

/** Tab id for the strategy currently open in the builder. */
export const BUILDER_ID = 'builder'

/** How many feed entries a strategy shows before the clock extends it. */
const FEED_START = 6

/**
 * A strategy's pause state before the user touches it: sample strategies follow
 * their own status, and "Deactivate all" in Settings pauses everything.
 */
function defaultPaused(id: string, s: AppState): boolean {
  if (id === BUILDER_ID) return s.allPaused
  const t = STRATS.find(x => x.name === id)
  if (!t) return false
  return s.allPaused || t.status === 'Paused'
}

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

/** '+₹4,180' / '−₹382' -> 4180 / -382 */
function parsePnl(text: string, up: boolean): number {
  const n = parseInt(text.replace(/[^0-9]/g, ''), 10) || 0
  return up ? n : -n
}

export const DEFAULT_PROPS: AppProps = {
  startStage: 'app',
  emptyState: false,
  connectionLost: false,
  ghostDecor: true,
  showPills: true,
}

const INITIAL: AppState = {
  screen: 'strategies',
  stage: 'landing',
  brokerStep: 'select', brokerPick: null, brokerName: 'Zerodha',
  signedIn: false, brokerLinked: false, backTo: 'strategies',
  authError: '', forgotNote: false, menuOpen: false,
  profileEditing: false, profileDraft: { name: '', email: '' },
  pwOpen: false, pwCur: '', pwNew: '', pwNew2: '', pwMsg: null,
  oClient: '', oPw: '', oTotp: '',
  suName: '', suEmail: '', suPw: '', suPw2: '',
  liEmail: '', liPw: '',
  profileName: 'Ananya Rao', profileEmail: 'ananya.rao@email.com',
  notifOpen: false, readAll: false,
  connLost: null,
  prefs: { exec: true, reject: true, pause: true },
  disconnect: 'idle', deleteText: '', allPaused: false,
  entryMode: 'condition',
  conds: [draftOf({
    kind: 'rule', symbol: 'RELIANCE', timeframe: '1D',
    left: { kind: 'indicator', indicator: 'price', params: {} },
    comparator: 'crosses_above',
    right: { kind: 'value', value: 2850 },
  })],
  joins: [],
  suggest: null,
  timeOn: false, tStart: '09:20', tEnd: '15:10',
  days: { Mon: true, Tue: true, Wed: true, Thu: true, Fri: true },
  side: 'BUY', actionSymbol: 'RELIANCE', sizing: 'auto', qty: '25',
  exitOpen: false, tpOn: true, tp: '4', slOn: true, sl: '2',
  risk: 5000,
  status: 'draft', algoId: '',
  btRange: '3 months', bt: null, stale: false,
  names: {}, renaming: null,
  monitorId: null, pausedIds: {}, feedLens: {}, tick: 0, demo: false,
  filters: { day: 'All dates', decision: 'All', symbol: 'All' },
  density: 'list', openRow: null, exported: false,
}

type Patch = Partial<AppState> | ((s: AppState) => Partial<AppState>)

const routeOf = (s: AppState): Route => ({ stage: s.stage, screen: s.screen, brokerStep: s.brokerStep })
const accessOf = (s: AppState) => ({
  signedIn: s.signedIn, brokerLinked: s.brokerLinked, brokerPick: s.brokerPick,
})

/** Transient UI that should not survive a change of page. */
const CLOSE_OVERLAYS: Partial<AppState> = {
  notifOpen: false, menuOpen: false, openRow: null, suggest: null, authError: '', forgotNote: false,
}

/**
 * First render: a URL hash (deep link, refresh, back/forward into the app)
 * wins; then an explicit `?stage=` (a debug override, applied unguarded); then
 * the saved session decides between the landing page and the app.
 */
function initialState(propsIn: Partial<AppProps>): AppState {
  const session = loadSession()
  const s: AppState = {
    ...INITIAL,
    signedIn: !!session || propsIn.startStage === 'app' || propsIn.startStage === 'broker',
    brokerLinked: session ? session.broker !== null : propsIn.startStage !== 'broker',
    profileName: session?.name || INITIAL.profileName,
    profileEmail: session?.email || INITIAL.profileEmail,
    brokerName: session?.broker || INITIAL.brokerName,
  }
  const fromHash = typeof window === 'undefined' ? null : hashToRoute(window.location.hash)
  if (fromHash) return { ...s, ...guardRoute({ ...routeOf(s), ...fromHash }, accessOf(s)) }
  if (propsIn.startStage) return { ...s, stage: propsIn.startStage }
  return { ...s, ...guardRoute({ ...routeOf(s), stage: session ? 'app' : 'landing' }, accessOf(s)) }
}

/** The current URL with `?stage=` dropped (the hash takes over) and a new hash. */
function urlWithHash(hash: string): string {
  const q = new URLSearchParams(window.location.search)
  q.delete('stage')
  const search = q.toString()
  return window.location.pathname + (search ? `?${search}` : '') + hash
}

export function useApp(propsIn: Partial<AppProps> = {}) {
  const props = { ...DEFAULT_PROPS, ...propsIn }
  const [S, setRaw] = useState<AppState>(() => initialState(propsIn))
  // Leaving a form that shouldn't be revisited with Back (log in, sign up, the
  // broker hand-off) replaces its history entry instead of pushing a new one.
  const replaceNext = useRef(true)
  // Captured once at mount; render derives every timestamp from this + `tick`,
  // so rendering never reads the wall clock.
  const [mountedAt] = useState(() => Date.now())

  const set = useCallback((patch: Patch) => {
    setRaw(s => ({ ...s, ...(typeof patch === 'function' ? patch(s) : patch) }))
  }, [])

  /** Any builder edit invalidates an existing backtest. */
  const touch = useCallback(
    // A live strategy is locked: every builder edit is ignored until "Edit Strategy".
    (patch: Partial<AppState>) => set(s => (s.status === 'live' ? {} : { ...patch, stale: !!s.bt })),
    [set],
  )

  // Drives the live feed and the oscillating P&L on the monitor screen.
  useEffect(() => {
    const t = setInterval(() => {
      setRaw(s => {
        const next: Partial<AppState> = { tick: s.tick + 1 }
        // Only the strategy the user is watching advances its feed.
        const id = s.monitorId ?? BUILDER_ID
        const paused = s.pausedIds[id] ?? defaultPaused(id, s)
        if (s.screen === 'monitor' && !paused && s.tick % 3 === 2) {
          const len = s.feedLens[id] ?? FEED_START
          next.feedLens = { ...s.feedLens, [id]: Math.min(FEED_LENGTH, len + 1) }
        }
        return { ...s, ...next }
      })
    }, TICK_MS)
    return () => clearInterval(t)
  }, [])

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
          : { ...routeOf(s), stage: s.signedIn ? 'app' : 'landing' }
        return { ...s, ...CLOSE_OVERLAYS, ...guardRoute(target, accessOf(s)) }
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
      })),
    [set],
  )

  /** Ends the demo session and returns to the landing page with a clean slate. */
  const signOut = useCallback((stage: 'landing' | 'signup') => {
    clearSession()
    setRaw(s => ({ ...INITIAL, stage, tick: s.tick }))
  }, [])

  /** Applies an edit to condition i; any edit marks an existing backtest stale. */
  const setDraft = useCallback(
    (i: number, edit: (d: CondDraft) => CondDraft) => {
      set(s => {
        if (s.status === 'live') return {}
        const conds = s.conds.map((d, k) => (k === i ? edit(d) : d))
        const out: Partial<AppState> = { conds, stale: !!s.bt, suggest: null }
        const sym = conds[0]?.cond.symbol
        if (i === 0 && sym && sym !== s.conds[0]?.cond.symbol) out.actionSymbol = sym
        return out
      })
    },
    [set],
  )

  const locked = S.status === 'live'
  const pills = props.showPills !== false
  const ghost = props.ghostDecor !== false

  /* ── conditions ── */
  const condIssues = S.conds.map(draftIssues)
  const condsValid = condIssues.every(x => Object.keys(x).length === 0)

  const conds = S.conds.map((d, i) => {
    const c = d.cond
    const issues = condIssues[i]
    const err = (field: string) => issues[field] ?? ''
    const ref = priceOf(c.symbol)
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
    const needle = String(typed).toLowerCase()
    const matches = q
      ? SYMS.filter(
          x => x.s.toLowerCase().indexOf(needle) === 0 || x.n.toLowerCase().indexOf(needle) >= 0,
        )
      : []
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
      joinOpts: (['AND', 'OR'] as Join[]).map(j => ({
        label: j,
        on: (S.joins[i - 1] || 'AND') === j,
        pick: () =>
          set(s => {
            if (s.status === 'live') return {}
            const joins = s.joins.slice()
            joins[i - 1] = j
            return { joins, stale: !!s.bt }
          }),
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
        set(s => s.status === 'live' ? {} : ({
          conds: s.conds.map((x, k) => (k === i ? setSymbol(x, 1, v) : x)),
          suggest: { i, field: 1 as const },
          stale: !!s.bt,
          actionSymbol: i === 0 ? v : s.actionSymbol,
        })),
      onSymbol2: (v: string) =>
        set(s => s.status === 'live' ? {} : ({
          conds: s.conds.map((x, k) => (k === i ? setSymbol(x, 2, v) : x)),
          suggest: { i, field: 2 as const },
          stale: !!s.bt,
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
      noMatch: !!q && matches.length === 0,
      suggestions: matches.map(x => ({
        sym: x.s,
        name: x.n,
        ltp: x.p.toLocaleString('en-IN'),
        pick: () => setDraft(i, y => setSymbol(y, suggestField, x.s)),
      })),
      remove: () =>
        set(s => s.status === 'live' ? {} : ({
          conds: s.conds.filter((_, k) => k !== i),
          // joins[k] sits between condition k and k+1, so drop the one before i.
          joins: s.joins.filter((_, k) => k !== i - 1),
          stale: !!s.bt,
          suggest: null,
        })),
    }
  })

  /* ── plain-English preview sentence ── */
  const previewParts: Pill[] = useMemo(() => {
    const parts: Pill[] = []
    const push = (t: string, isPill: boolean) =>
      parts.push({ t, pill: !!(isPill && pills), text: !(isPill && pills) })

    const immediate = S.entryMode === 'immediate'
    if (!immediate) push('When ', false)
    if (!immediate) {
      conditionsSentence(S.conds.map(d => d.cond), S.joins).forEach(p => push(p.t, p.pill))
    }
    if (S.timeOn && !immediate) {
      push(' between ', false)
      push(S.tStart + '–' + S.tEnd, true)
      push(' on ' + DAYS.filter(d => S.days[d]).join(', '), false)
    }
    if (!immediate) push(', ', false)
    const side = S.side === 'BUY' ? 'buy' : 'sell'
    push(immediate ? side.charAt(0).toUpperCase() + side.slice(1) : side, true)
    push(' ', false)
    push(S.sizing === 'auto' ? 'a volatility-adjusted quantity' : S.qty + ' shares', true)
    push(' of ', false)
    push(S.actionSymbol || '—', true)
    if (immediate) push(' immediately on activation', false)
    push(', risking no more than ', false)
    push(inr(S.risk), true)
    push(' on the trade', false)
    if (S.exitOpen && (S.tpOn || S.slOn)) {
      push('. Exit at ', false)
      if (S.tpOn) push('+' + S.tp + '% profit', true)
      if (S.tpOn && S.slOn) push(' or ', false)
      if (S.slOn) push('−' + S.sl + '% loss', true)
    }
    push('.', false)
    return parts
  }, [S.entryMode, S.conds, S.joins, S.timeOn, S.tStart, S.tEnd, S.days, S.side, S.sizing, S.qty,
      S.actionSymbol, S.risk, S.exitOpen, S.tpOn, S.tp, S.slOn, S.sl, pills])

  /* ── backtest view ── */
  const bt = S.bt
  const btStats = bt
    ? bt.stats.map(s => ({
        label: s.label,
        value: s.value,
        pos: s.sign === 1,
        neg: s.sign === -1,
        neutral: s.sign === 0,
        ghost,
        ghostChar: String(s.value).replace(/[^0-9]/g, '').charAt(0) || '0',
      }))
    : []

  /* ── intraday chart (monitor), seeded per symbol so each tab differs ── */
  const intraday = useCallback((sym: string) => {
    const seed = 97 + sym.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0)
    const r2 = rng(seed)
    let px = priceOf(sym)
    const dpts: number[] = []
    for (let i = 0; i <= 48; i++) {
      px += (r2() - 0.46) * (priceOf(sym) * 0.0032)
      dpts.push(px)
    }
    const dmin = Math.min(...dpts)
    const dmax = Math.max(...dpts)
    const dxy = dpts.map((v, i) => [i * (400 / 48), 150 - ((v - dmin) / (dmax - dmin || 1)) * 130])
    const dayCurve = dxy.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
    const ei = 14
    return {
      dayCurve,
      dayArea: '0,160 ' + dayCurve + ' 400,160',
      execX: dxy[ei][0].toFixed(1),
      execY: dxy[ei][1].toFixed(1),
    }
  }, [])

  /* ── audit ── */
  const f = S.filters
  const filtered = AUDIT.filter(
    r =>
      (f.day === 'All dates' || r.day === f.day) &&
      (f.decision === 'All' || r.decision === f.decision) &&
      (f.symbol === 'All' || r.sym === f.symbol),
  )
  const rows = filtered.map((r, i) => ({
    ts: r.ts, sym: r.sym, signal: r.signal, qty: r.qty, tag: r.tag,
    bg: i % 2 === 1 ? '#fbfaf6' : '#fffefb',
    accent: r.decision === 'Rejected' ? '#d8a596' : 'transparent',
    tsDate: r.ts.split(' · ')[0],
    tsTime: r.ts.split(' · ')[1] || '',
    hasOrder: !!r.order,
    order: r.order || '—',
    executed: r.decision === 'Executed',
    rejected: r.decision === 'Rejected',
    rationale: r.rationale,
    open: S.openRow === r.ts,
    toggle: () => set(s => ({ openRow: s.openRow === r.ts ? null : r.ts })),
    meta: [
      { k: 'Decision', v: r.decision },
      { k: 'Compliance', v: r.tag },
      { k: 'Broker order', v: r.order || 'none — no order sent' },
      { k: 'Algo-ID', v: 'NCT-4471-XG' },
    ],
  }))

  const mkOpts = (grp: 'day' | 'decision' | 'symbol', list: string[]) =>
    list.map(v => ({
      label: v,
      on: f[grp] === v,
      pick: () => set(s => ({ filters: { ...s.filters, [grp]: v }, openRow: null })),
    }))

  /* ── live monitor: one tab per monitorable strategy ── */
  const monitorId = S.monitorId ?? BUILDER_ID

  /** What we call a strategy when the user hasn't named it. */
  const autoBuilderName = S.actionSymbol ? `${S.actionSymbol} strategy` : 'Untitled strategy'
  const nameOf = (id: string, fallback: string) => S.names[id]?.trim() || fallback
  const builderLabel = nameOf(BUILDER_ID, autoBuilderName)

  type Monitorable = {
    id: string
    name: string
    sym: string
    qty: number
    avgPrice: number
    isBuilder: boolean
    live: boolean
    basePnl: number
    sentence: Pill[]
    feedCtx: Parameters<typeof feedFor>[0]
  }

  const monitorable: Monitorable[] = [
    {
      id: BUILDER_ID,
      name: builderLabel,
      sym: S.actionSymbol || 'RELIANCE',
      qty: 18,
      avgPrice: 2851.4,
      isBuilder: true,
      live: S.status === 'live',
      basePnl: 1240,
      sentence: previewParts,
      feedCtx: {
        sym: S.actionSymbol || 'RELIANCE',
        qty: 18,
        trigger: S.conds[0] ? triggerLabel(S.conds[0].cond) : '',
        triggerText: 'the entry condition matched on '
          + timeframePhrase(S.conds[0]?.cond.timeframe ?? '1D'),
        orderId: 'NSE-8841207',
      },
    },
    ...STRATS.filter(t => t.status !== 'Draft').map(t => ({
      id: t.name,
      name: nameOf(t.name, t.name),
      sym: t.sym,
      qty: t.qty,
      avgPrice: t.avgPrice,
      isBuilder: false,
      live: true,
      basePnl: parsePnl(t.pnl, t.up),
      sentence: t.sentence.map(p => ({ t: p.t, pill: p.pill && pills, text: !(p.pill && pills) })),
      feedCtx: {
        sym: t.sym, qty: t.qty, trigger: t.trigger,
        triggerText: t.triggerText, orderId: t.orderId,
      },
    })),
  ]

  const selected = monitorable.find(m => m.id === monitorId) ?? monitorable[0]
  const selPaused = S.pausedIds[selected.id] ?? defaultPaused(selected.id, S)

  const monitorTabs = monitorable.map(m => {
    const paused = S.pausedIds[m.id] ?? defaultPaused(m.id, S)
    return {
      id: m.id,
      name: m.name,
      sym: m.sym,
      on: m.id === selected.id,
      running: !paused,
      draft: m.isBuilder && !m.live,
      pick: () => set({ monitorId: m.id, notifOpen: false }),
    }
  })

  /* ── live feed for the selected strategy ── */
  const now = mountedAt + S.tick * TICK_MS
  const feedLen = S.feedLens[selected.id] ?? FEED_START
  const feed = feedFor(selected.feedCtx)
    .slice(0, feedLen)
    .map((e, i) => ({
      time: new Date(now - (feedLen - i) * 42000).toLocaleTimeString('en-IN', { hour12: false }),
      tag: e.tag || 'Signal',
      title: e.title,
      body: e.body,
      isReject: e.kind === 'reject',
    }))
    .reverse()

  // A paused strategy holds its last known number rather than ticking.
  const pnl = selPaused
    ? selected.basePnl
    : selected.basePnl + Math.round(Math.sin(S.tick / 2 + selected.qty) * 380)
  const monReady = S.status === 'live' || S.demo || props.emptyState !== true

  /* ── strategies overview ── */
  const emptyState = props.emptyState === true
  const sparks = useMemo(
    () =>
      STRATS.map((t, i) => {
        const r = rng(31 + i * 17)
        let v = 20
        const pts: number[] = []
        for (let k = 0; k <= 22; k++) {
          v += (r() - (t.up ? 0.42 : 0.56)) * 5.5
          pts.push(v)
        }
        const lo = Math.min(...pts)
        const hi = Math.max(...pts)
        return pts
          .map((y, k) => `${(k * (120 / 22)).toFixed(1)},${(36 - ((y - lo) / (hi - lo || 1)) * 32).toFixed(1)}`)
          .join(' ')
      }),
    [],
  )
  const strats = STRATS.map((t, i) => {
    const status = S.allPaused && t.status === 'Active' ? 'Paused' : t.status
    return {
      id: t.name,
      name: nameOf(t.name, t.name),
      renaming: S.renaming === t.name,
      // The field edits the raw override, not the resolved display name, so it
      // can be cleared to fall back to the original name.
      nameDraft: S.names[t.name] ?? '',
      startRename: () =>
        set(s => ({ renaming: t.name, names: { ...s.names, [t.name]: s.names[t.name] ?? t.name } })),
      onRename: (v: string) => set(s => ({ names: { ...s.names, [t.name]: v } })),
      commitRename: () =>
        set(s => {
          const names = { ...s.names }
          if (!names[t.name]?.trim()) delete names[t.name]
          return { renaming: null, names }
        }),
      pnl: t.pnl, pnlLabel: t.pnlLabel, up: t.up, down: !t.up,
      isActive: status === 'Active', isPaused: status === 'Paused', isDraft: status === 'Draft',
      sentence: t.sentence.map(p => ({ t: p.t, pill: p.pill && pills, text: !(p.pill && pills) })),
      spark: sparks[i],
      open: () =>
        set({
          screen: t.status === 'Draft' ? 'builder' : 'monitor',
          monitorId: t.status === 'Draft' ? null : t.name,
          demo: true,
          notifOpen: false,
        }),
    }
  })

  /* ── notifications ── */
  const unread = S.readAll ? 0 : NOTIFS.filter(n => n.unread).length
  const notifs = NOTIFS.map(n => ({
    time: n.time, tag: n.tag, title: n.title, body: n.body,
    unread: n.unread && !S.readAll,
    action: !!n.action,
    actionLabel: n.action,
    onAction: () =>
      set(s => ({
        ...CLOSE_OVERLAYS,
        connLost: false,
        screen: (n.goTo as Screen) || s.screen,
      })),
  }))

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

  const connSummary = [
    {
      label: 'Broker account',
      value:
        (S.brokerPick === 'Upstox' ? 'UP' : S.brokerPick === 'Fyers' ? 'FY' : 'ZR') + '••••4471',
    },
    { label: 'Connected at', value: '17 Sep · 09:04 IST' },
    { label: 'Static IP whitelist', value: '49.36.•••.112 · verified' },
    { label: 'Two-factor authentication', value: 'Active · TOTP' },
  ]

  return {
    props, state: S, set, touch,

    /* nav + chrome */
    navItems: ([
      ['strategies', 'Strategies'],
      ['builder', 'Strategy Builder'],
      ['monitor', 'Live Monitor'],
      ['audit', 'Audit Log'],
    ] as [Screen, string][]).map(([k, l]) => ({
      label: l, active: S.screen === k, go: go(k),
    })),
    brokerMasked: 'XXXX-4471',
    showChrome: stage === 'app',
    isBuilder: inApp && S.screen === 'builder',
    isMonitor: inApp && S.screen === 'monitor',
    isAudit: inApp && S.screen === 'audit',
    isStrategies: inApp && S.screen === 'strategies',
    isSettings: inApp && S.screen === 'settings',
    goBuilder: go('builder'), goMonitor: go('monitor'), goAudit: go('audit'),
    goStrategies: go('strategies'),
    openBuilderInMonitor: () =>
      set({ ...CLOSE_OVERLAYS, screen: 'monitor', monitorId: BUILDER_ID }),
    /** Settings' back link: the screen the user came from. */
    backLabel: SCREEN_LABEL[S.backTo === 'settings' ? 'strategies' : S.backTo],
    goBack: go(S.backTo === 'settings' ? 'strategies' : S.backTo),
    ghost,

    isLanding: stage === 'landing',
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
    logout: () => signOut('landing'),
    menuOpen: S.menuOpen,
    toggleMenu: () => set(s => ({ menuOpen: !s.menuOpen, notifOpen: false })),
    closeOverlays: () => set({ notifOpen: false, menuOpen: false }),
    notifOpen: S.notifOpen, notifs, unreadCount: unread, hasUnread: unread > 0,
    toggleNotif: () => set(s => ({ notifOpen: !s.notifOpen, menuOpen: false })),
    markRead: () => set({ readAll: true }),
    connLost: connDown,
    reconnect: () => set({ connLost: false }),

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
        ...CLOSE_OVERLAYS, stage: 'broker', brokerStep: 'select', brokerPick: null,
        signedIn: true, brokerLinked: false,
        profileName: name, profileEmail: email, suPw: '', suPw2: '',
      })
    },
    goLanding: () => set({ ...CLOSE_OVERLAYS, stage: 'landing' }),
    goLogin: () => set({ ...CLOSE_OVERLAYS, stage: 'login' }),
    goSignup: () => set({ ...CLOSE_OVERLAYS, stage: 'signup' }),
    /** Landing CTAs: sign up when signed out, straight back into the app when signed in. */
    goPrimary: () =>
      set(s => ({ ...CLOSE_OVERLAYS, ...guardRoute({ ...routeOf(s), stage: s.signedIn ? 'app' : 'signup' }, accessOf(s)) })),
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
      saveSession({ name, email, broker: S.brokerName })
      replaceNext.current = true
      set({
        ...CLOSE_OVERLAYS, stage: 'app', screen: 'strategies',
        signedIn: true, brokerLinked: true, profileName: name, profileEmail: email, liPw: '',
      })
    },

    /* broker connect */
    brokers: [
      { name: 'Zerodha', mark: 'ZRD', note: 'Kite Connect · most common' },
      { name: 'Upstox', mark: 'UPX', note: 'Upstox API v2' },
      { name: 'Fyers', mark: 'FYR', note: 'Fyers API v3' },
    ].map(b => ({ ...b, on: S.brokerPick === b.name, pick: () => set({ brokerPick: b.name }) })),
    brokerChosen: !!S.brokerPick,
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
      saveSession({ name: S.profileName, email: S.profileEmail, broker })
      // Back from "Connected" shouldn't land on the broker's login form again.
      replaceNext.current = true
      set({
        ...CLOSE_OVERLAYS, brokerStep: 'done', brokerName: broker, brokerLinked: true,
        connLost: false, oPw: '', oTotp: '',
      })
    },
    enterApp: () => {
      replaceNext.current = true
      set({ ...CLOSE_OVERLAYS, stage: 'app', screen: 'strategies' })
    },
    connSummary,

    /* strategies overview */
    strats, hasStrats: !emptyState, noStrats: emptyState,
    activeCount: strats.filter(t => t.isActive).length,
    aggStats: [
      { label: 'Combined P&L today', value: '+₹6,412', neutral: false, pos: true },
      { label: 'Trades this week', value: '31', neutral: true, pos: false },
      { label: 'Win rate this week', value: '61%', neutral: true, pos: false },
    ].map(s => ({
      ...s, ghost,
      ghostChar: String(s.value).replace(/[^0-9]/g, '').charAt(0) || '0',
    })),

    /* settings */
    notifPrefs: ([
      { k: 'exec', label: 'Trade executed', note: 'Every filled order, with quantity and price.' },
      { k: 'reject', label: 'Signal rejected', note: 'Duplicate guards, risk-ceiling breaches, window blocks.' },
      { k: 'pause', label: 'Strategy paused or errored', note: 'Loss limits, broker session drops, API errors.' },
    ] as const).map(p => ({
      label: p.label, note: p.note, on: !!S.prefs[p.k],
      toggle: () => set(s => ({ prefs: { ...s.prefs, [p.k]: !s.prefs[p.k] } })),
    })),
    disconnectIdle: S.disconnect === 'idle',
    disconnectAsking: S.disconnect === 'asking',
    askDisconnect: () => set({ disconnect: 'asking' }),
    cancelDisconnect: () => set({ disconnect: 'idle' }),
    confirmDisconnect: () =>
      set({ disconnect: 'idle', connLost: true, allPaused: true, pausedIds: {} }),
    deactivateAll: () => set(s => ({ allPaused: !s.allPaused, pausedIds: {} })),
    deactivateLabel: S.allPaused ? 'All deactivated' : 'Deactivate all',
    deleteArmed: S.deleteText.trim().toUpperCase() === 'DELETE',
    doDelete: () => signOut('signup'),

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
    saveProfile: () =>
      set(s => {
        const email = s.profileDraft.email.trim()
        if (!EMAIL_RE.test(email)) return {}
        const name = s.profileDraft.name.trim() || nameFromEmail(email)
        saveSession({ name, email, broker: s.brokerLinked ? s.brokerName : null })
        return { profileEditing: false, profileName: name, profileEmail: email }
      }),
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
    // Naming is metadata, so it deliberately does not invalidate the backtest.
    strategyName: S.names[BUILDER_ID] ?? '',
    strategyNamePlaceholder: autoBuilderName,
    strategyDisplayName: builderLabel,
    onStrategyName: (v: string) => set(s => ({ names: { ...s.names, [BUILDER_ID]: v } })),
    isImmediate: S.entryMode === 'immediate',
    entryModeOpts: ([
      { k: 'condition', l: 'Wait for a condition' },
      { k: 'immediate', l: 'Enter immediately on activation' },
    ] as const).map(o => ({
      label: o.l,
      on: S.entryMode === o.k,
      pick: () => { if (!locked) touch({ entryMode: o.k }) },
    })),
    conds, condCount: S.conds.length,
    canAddCond: S.conds.length < 3 && !locked,
    addCond: () =>
      set(s => s.status === 'live' || s.conds.length >= 3 ? {} : ({
        conds: s.conds.concat([draftOf({
          ...defaultCondition(s.conds[0].cond.symbol, 'rsi', priceOf(s.conds[0].cond.symbol)),
          right: { kind: 'value', value: 32 },
        })]),
        joins: s.joins.concat(['AND' as const]),
        stale: !!s.bt,
      })),
    toggleTime: () => touch({ timeOn: !S.timeOn }),
    locked,
    dayOpts: DAYS.map(d => ({
      label: d,
      on: !!S.days[d],
      toggle: () =>
        set(s => (s.status === 'live' ? {} : { days: { ...s.days, [d]: !s.days[d] }, stale: !!s.bt })),
    })),
    sideOpts: (['BUY', 'SELL'] as const).map(v => ({
      label: v, on: S.side === v, pick: () => touch({ side: v }),
    })),
    sizeOpts: ([
      { k: 'fixed', l: 'Fixed quantity' },
      { k: 'auto', l: 'Auto-size' },
    ] as const).map(o => ({
      label: o.l, on: S.sizing === o.k, pick: () => touch({ sizing: o.k }),
    })),
    isAuto: S.sizing === 'auto', isFixed: S.sizing === 'fixed',
    exitBtnLabel: S.exitOpen ? '– Hide exit rules' : '+ Add exit rule',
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
    riskText: S.risk.toLocaleString('en-IN'),
    onRisk: (v: string) => {
      const n = parseInt(String(v).replace(/[^0-9]/g, ''), 10)
      touch({ risk: isNaN(n) ? 0 : n })
    },
    riskPresets: [1000, 2500, 5000, 10000, 25000].map(v => ({
      label: '₹' + v.toLocaleString('en-IN'),
      on: S.risk === v,
      pick: () => touch({ risk: v }),
    })),
    riskPctNote: ((S.risk / 500000) * 100).toFixed(1) + '%',
    compliance: [
      { label: 'Broker account', value: 'ZR••••4471', ok: true },
      { label: 'Static IP whitelist', value: '49.36.•••.112 · verified', ok: true },
      { label: 'Two-factor authentication', value: 'Active · TOTP', ok: true },
      { label: 'Algo-ID', value: S.algoId || 'issued on activation', ok: !!S.algoId },
    ],
    previewParts,
    isDraft: S.status === 'draft', isLive: S.status === 'live',
    stateNote:
      S.status === 'live'
        ? 'Live. Fields are locked while the strategy is running.'
        : 'Not saved. Nothing runs until you activate it.',
    hasBT: !!S.bt,
    canActivate: !!S.bt && S.status === 'draft' && !S.stale,
    rangeOpts: ['1 month', '3 months', '6 months', '1 year'].map(v => ({
      label: v,
      on: S.btRange === v,
      pick: () => set(s => ({ btRange: v, bt: makeBacktest(v, s) })),
    })),
    // Immediate entry ignores the conditions, so only condition mode needs them valid.
    canRun: S.entryMode === 'immediate' || condsValid,
    runBacktest: () =>
      set(s => {
        if (s.entryMode !== 'immediate' && !s.conds.map(draftIssues).every(x => !Object.keys(x).length)) return {}
        return { bt: makeBacktest(s.btRange, s), stale: false }
      }),
    activate: () =>
      set({
        status: 'live', algoId: 'NCT-4471-XG', stale: false, suggest: null,
        monitorId: BUILDER_ID,
      }),
    edit: () => set({ status: 'draft' }),
    btStats,
    btCurve: bt?.curve ?? '', btArea: bt?.area ?? '',
    btLossX: bt?.lossX ?? '0', btLossY: bt?.lossY ?? '0',
    btTrades: bt?.trades ?? [],
    btOpenedAt: bt?.openedAt ?? null,

    /* monitor */
    monEmpty: !monReady, monLive: monReady,
    startDemo: () => set({ demo: true }),
    monitorTabs,
    hasMultipleStrategies: monitorTabs.length > 1,
    selectedStrategy: selected.name,
    selectedIsBuilder: selected.isBuilder,
    selectedIsDraft: selected.isBuilder && !selected.live,
    running: !selPaused,
    togglePause: () =>
      set(s => ({
        pausedIds: { ...s.pausedIds, [selected.id]: !(s.pausedIds[selected.id] ?? defaultPaused(selected.id, s)) },
      })),
    monitorSentence: selected.sentence,
    monitorName: selected.name,
    lastCheck: new Date(now).toLocaleTimeString('en-IN', { hour12: false }),
    algoIdDisplay: selected.isBuilder
      ? S.algoId || 'NCT-4471-XG (sample)'
      : 'NCT-4471-XG',
    feed, feedCount: feed.length,
    posSymbol: selected.sym,
    posQty: String(selected.qty),
    posAvg: '₹' + selected.avgPrice.toLocaleString('en-IN', { minimumFractionDigits: 2 }),
    posLtp: '₹' + (selected.avgPrice + pnl / selected.qty).toFixed(2),
    pnlText: (pnl >= 0 ? '+' : '') + inr(pnl),
    pnlUp: pnl >= 0, pnlDown: pnl < 0,
    ...intraday(selected.sym),

    /* audit */
    auditEmpty: props.emptyState === true,
    auditFull: props.emptyState !== true,
    totalRecords: AUDIT.length, shownCount: rows.length, noRows: rows.length === 0,
    hasRows: rows.length > 0,
    cols: ['Timestamp', 'Symbol', 'Signal type', 'Decision', 'Qty', 'Compliance tag', 'Broker order ID']
      .map(l => ({ label: l, num: l === 'Qty' })),
    rows,
    filterGroups: [
      { label: 'Date range', opts: mkOpts('day', ['All dates', '17 Sep', '16 Sep', '15 Sep', '14 Sep', '13 Sep']) },
      { label: 'Decision', opts: mkOpts('decision', ['All', 'Executed', 'Rejected']) },
      { label: 'Stock symbol', opts: mkOpts('symbol', ['All'].concat(SYMS.map(x => x.s))) },
    ],
    clearFilters: () =>
      set({ filters: { day: 'All dates', decision: 'All', symbol: 'All' }, openRow: null }),
    densityOpts: ([
      { k: 'list', l: 'List' },
      { k: 'grid', l: 'Grid' },
    ] as const).map(o => ({ label: o.l, on: S.density === o.k, pick: () => set({ density: o.k }) })),
    isList: S.density === 'list', isGrid: S.density === 'grid',
    exportLabel: S.exported ? 'Exported' : 'Export CSV',
    exportCsv: () => {
      const head = 'Timestamp,Symbol,Signal,Decision,Quantity,Compliance,BrokerOrderID\n'
      const body = filtered
        .map(r => [r.ts, r.sym, '"' + r.signal + '"', r.decision, r.qty, '"' + r.tag + '"', r.order].join(','))
        .join('\n')
      const url = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }))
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
