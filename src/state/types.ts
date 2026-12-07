import type { CompareCondition, Join, Rule, SentencePart, StrategyCondition } from './conditions'
import type { Strategy } from './strategy'

export type Stage = 'app' | 'signup' | 'login' | 'broker'
export type Screen = 'strategies' | 'builder' | 'monitor' | 'audit' | 'settings'
export type BrokerStep = 'select' | 'oauth' | 'done'
/** The builder's sizing choice (the form field). */
export type SizingMode = 'auto' | 'fixed'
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
   * session opens the app and everyone else gets the log-in form.
   */
  startStage?: Stage
  /** Render the zero-data variants of Strategies / Monitor / Audit. */
  emptyState: boolean
  /** Start with the broker session down. */
  connectionLost: boolean
  /** Oversized ghost numerals behind stat tiles. */
  ghostDecor: boolean
  /** Render strategy sentences with inline value pills. */
  showPills: boolean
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
  /** When the simulated broker link was made (from the session), or null. */
  brokerConnectedAt: number | null
  oClient: string; oPw: string; oTotp: string
  suName: string; suEmail: string; suPw: string; suPw2: string
  liEmail: string; liPw: string
  profileName: string; profileEmail: string
  notifOpen: boolean
  /** Notifications at or before this (simulated) time count as read. Saved per user (nct.notifs.read:<email>). */
  readAt: number
  connLost: boolean | null
  prefs: { exec: boolean; reject: boolean; pause: boolean }
  disconnect: 'idle' | 'asking'
  deleteText: string
  /** Email whose strategies are loaded and saved (per-user store); null when signed out or in ?empty=1. */
  owner: string | null
  /** One-line note when loading had to skip, repair or back up saved data. */
  loadNote: string
  /** The signed-in user's strategies and the one open in the builder. */
  strategies: Strategy[]
  selectedId: string | null
  /** Why the last lifecycle action was refused (empty when it succeeded). */
  notice: string
  /** The "go live with real orders, no paper run" confirmation is showing. */
  confirmGoLive: boolean
  /** The runner's clock (epoch ms): wall-clock time, or simulated time with ?paperSpeed. */
  now: number
  /* Builder form for the selected strategy (see strategyForm.ts). */
  conds: CondDraft[]
  join: Join
  suggest: { i: number; field: 1 | 2 } | null
  timeOn: boolean; tStart: string; tEnd: string
  days: Record<string, boolean>
  side: 'BUY' | 'SELL'
  actionSymbol: string
  sizing: SizingMode
  qty: string
  exitOpen: boolean
  tpOn: boolean; tp: string
  slOn: boolean; sl: string
  risk: number
  /** Which strategy card (by id) is being renamed inline on the Strategies page. */
  renaming: string | null
  /** Which Live Monitor tab (strategy id) is selected; null = the first one. */
  monitorId: string | null
  filters: { day: string; decision: string; mode: string; symbol: string }
  density: Density
  openRow: string | null
  exported: boolean
}

export type Pill = SentencePart & { text: boolean }
