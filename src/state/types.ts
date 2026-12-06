import type { SentencePart } from '../data/mock'
import type { CompareCondition, Join, Rule, StrategyCondition } from './conditions'

export type Stage = 'landing' | 'app' | 'signup' | 'login' | 'broker'
export type Screen = 'strategies' | 'builder' | 'monitor' | 'audit' | 'settings'
export type BrokerStep = 'select' | 'oauth' | 'done'
export type Sizing = 'auto' | 'fixed'
export type Density = 'list' | 'grid'

/**
 * One condition card in the builder. `cond` is the engine-ready JSON; the rest
 * is editor state that never leaves the browser.
 */
export type CondDraft = {
  cond: StrategyCondition
  /**
   * Raw text of numeric inputs being edited, keyed by field path ('left.period',
   * 'right.value', 'lookback', ...). Lets a field be blank or half-typed without
   * putting a non-number into `cond`.
   */
  text: Record<string, string>
  /** Last rule used per left indicator, restored when the user switches back to it. */
  saved: Record<string, Rule>
  /** Last "Compare two stocks" setup, restored when switching back to it. */
  savedCompare?: CompareCondition
}

export type AppProps = {
  /**
   * Which flow the app opens on. Left unset, a returning visitor with a saved
   * session opens the app and everyone else gets the landing page.
   */
  startStage: Stage
  /** Render the zero-data variants of Strategies / Monitor / Audit. */
  emptyState: boolean
  /** Start with the broker session down. */
  connectionLost: boolean
  /** Oversized ghost numerals behind stat tiles. */
  ghostDecor: boolean
  /** Render strategy sentences with inline value pills. */
  showPills: boolean
}

export type BtStat = { label: string; value: string; sign: -1 | 0 | 1 }
export type BtTrade = {
  date: string; pre: string; sym: string; mid: string
  pnl: string; win: boolean; loss: boolean
}
export type Backtest = {
  curve: string; area: string
  /** Set for immediate-entry strategies, which open at the start of the period. */
  openedAt: string | null
  lossX: string; lossY: string
  trades: BtTrade[]
  stats: BtStat[]
}

export type AppState = {
  screen: Screen
  stage: Stage
  brokerStep: BrokerStep
  /** Demo sign-in: true once the visitor has signed up or logged in (or a session was restored). */
  signedIn: boolean
  /** Whether a broker has been connected. New sign-ups must connect one before the app opens. */
  brokerLinked: boolean
  /** Where Settings' back link returns to. */
  backTo: Screen
  /** Inline message under the sign-up / log-in / broker form. */
  authError: string
  forgotNote: boolean
  menuOpen: boolean
  profileEditing: boolean
  profileDraft: { name: string; email: string }
  pwOpen: boolean
  pwCur: string; pwNew: string; pwNew2: string
  pwMsg: { ok: boolean; text: string } | null
  brokerPick: string | null
  brokerName: string
  oClient: string; oPw: string; oTotp: string
  suName: string; suEmail: string; suPw: string; suPw2: string
  liEmail: string; liPw: string
  profileName: string; profileEmail: string
  notifOpen: boolean; readAll: boolean
  connLost: boolean | null
  prefs: { exec: boolean; reject: boolean; pause: boolean }
  disconnect: 'idle' | 'asking'
  deleteText: string
  allPaused: boolean
  /** 'immediate' skips the entry conditions and trades as soon as it is activated. */
  entryMode: 'condition' | 'immediate'
  conds: CondDraft[]
  joins: Join[]
  suggest: { i: number; field: 1 | 2 } | null
  timeOn: boolean; tStart: string; tEnd: string
  days: Record<string, boolean>
  side: 'BUY' | 'SELL'
  actionSymbol: string
  sizing: Sizing
  qty: string
  exitOpen: boolean
  tpOn: boolean; tp: string
  slOn: boolean; sl: string
  risk: number
  status: 'draft' | 'live'
  algoId: string
  btRange: string
  bt: Backtest | null
  stale: boolean
  /**
   * User-supplied strategy names, keyed by strategy id (the builder's own
   * strategy uses BUILDER_ID). Absent or blank falls back to the auto-derived
   * name, so the field can always be cleared.
   */
  names: Record<string, string>
  /** Which strategy card is being renamed inline on the Strategies page. */
  renaming: string | null
  /** Which Live Monitor tab is selected; null falls back to the builder tab. */
  monitorId: string | null
  /** Per-strategy pause state, keyed by tab id. Absent = use the default. */
  pausedIds: Record<string, boolean>
  /** Per-strategy decision-feed length, keyed by tab id. */
  feedLens: Record<string, number>
  tick: number
  demo: boolean
  filters: { day: string; decision: string; symbol: string }
  density: Density
  openRow: string | null
  exported: boolean
}

export type Pill = SentencePart & { text: boolean }
