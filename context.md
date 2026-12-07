# NoCodeTrader — Project Context (for LLM assistants)

> Paste this file into ChatGPT / Claude before asking questions about the codebase.
> It describes what the project is, how it is built, how data flows, the exact
> domain rules the code enforces, and where every piece lives. Verified against
> the source on 7 Dec 2026 (`main` @ `9634844`).

---

## 1. One-paragraph summary

NoCodeTrader is a **front-end-only React 19 + TypeScript + Vite** prototype of a
**no-code algorithmic-trading strategy builder for Indian retail traders** (NSE cash
equities, modelled on SEBI's retail algo-trading framework). A user builds an entry
rule from dropdowns (e.g. *"When RELIANCE price crosses above its EMA(20) on the daily
chart, buy a volatility-adjusted quantity, risking no more than ₹5,000…"*), sees it
read back as a plain-English sentence, validates it with a **paper run** (the real rule
engine stepping minute-by-minute over market data with simulated fills for ≥ 3 full
trading days), and can **activate** it only if a completed paper run tested *that exact
spec* (checked via a 64-bit hash). Live strategies currently still trade through the same
engine with simulated fills. Every decision is written to an **append-only, SHA-256
hash-chained audit ledger** in `localStorage`. There is **no backend, no real auth, no
real broker API and no real market data** — market data is a deterministic synthetic
`FixtureFeed` behind a `MarketFeed` interface designed to be swapped for a broker feed
(e.g. Zerodha Kite).

---

## 2. Tech stack

| Concern | Choice |
|---|---|
| UI | React 19.2 function components + hooks, `StrictMode` |
| Language | TypeScript ~6.0, `strict`, bundler module resolution, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals/Parameters` |
| Build/dev | Vite 8.3 + `@vitejs/plugin-react` 6.1 |
| Styling | **Inline style objects** using design tokens in `src/lib/theme.ts`. Tailwind v4 is wired into Vite/`index.css` but **no component uses Tailwind classes** |
| Tests | Vitest 5.1 (unit tests only, node env, no DOM/e2e) |
| Lint | oxlint 1.81 (`react`, `typescript`, `oxc` plugins; `rules-of-hooks` = error) |
| Charts | Hand-built inline SVG polylines (no chart lib) |
| Routing | Custom hash routing (`#/strategies` …) mirrored from state; **no router library** |
| Persistence | `localStorage` only |
| Hashing | `crypto.subtle` SHA-256 (ledger), FNV-1a 64-bit via BigInt (spec hash) |
| Runtime deps | **Only `react` and `react-dom`** |
| Fonts | Google Fonts: Outfit (display), Manrope (body), JetBrains Mono (numbers) |

Scripts: `npm run dev` · `npm run build` (`tsc -b && vite build`) · `npm run lint` · `npm test` (`vitest run`) · `npm run preview`.

Current health (verified): `tsc -b` 0 errors · `oxlint` exit 0 · **Vitest 223/223 passing in 13 files**.

---

## 3. Directory map

```
index.html                  Root HTML, mounts /src/main.tsx
src/
├── main.tsx                createRoot → <App {...propsFromUrl()} />
├── App.tsx                 Chooses which screen to render from the useApp view-model
├── index.css               Font import, Tailwind import (unused), base styles, keyframes
│
├── engine/                 ★ PURE, DETERMINISTIC trading engine (no clock/random/storage)
│   ├── types.ts            Bar, PaperRun, PaperEvent, PaperPosition, PaperTrade, Reject/ExitReason
│   ├── market.ts           IST calendar: session times, stub holidays, trading-day helpers
│   ├── feed.ts             MarketFeed interface + FixtureFeed (seeded synthetic 1-min bars)
│   ├── indicators.ts       12 indicators as bar-aligned series with null warm-up; warmupBars()
│   ├── evaluate.ts         explainCondition / explainEntry → pass + plain-English reason
│   ├── sizing.ts           Risk-ceiling + ATR-adjusted position sizing (explainable)
│   ├── costs.ts            Slippage + Indian intraday cost ASSUMPTIONS (brokerage, STT, GST…)
│   ├── compliance.ts       Pre-trade checks (broker, static IP, 2FA, Algo-ID)
│   ├── paper.ts            createPaperRun, stepPaperRun, applyGap, closeOutPosition, buildReport
│   └── *.test.ts
│
├── state/                  App/domain layer
│   ├── useApp.ts           ★ THE central hook: all AppState + a flat view-model for screens (~1350 lines)
│   ├── types.ts            AppState, AppProps, Stage, Screen, BrokerStep, CondDraft, SizingMode…
│   ├── conditions.ts       ★ Condition model, INDICATORS/COMPARATORS registries, defaults,
│   │                         validation, canonical JSON, hashJson/hash64, sentence generator
│   ├── condEdit.ts         Pure editor ops on a CondDraft (pickLeft, pickRight, setNumber…)
│   ├── strategy.ts         ★ StrategySpec / Strategy types, specHash, sentence, pure helpers
│   ├── strategyValidate.ts validateSpec(): whole-strategy errors + warnings
│   ├── strategyForm.ts     Builder form ↔ StrategySpec conversion; normSymbol, parseRupees
│   ├── strategyStore.ts    Per-user localStorage keys; guarded, versioned load/save; backups
│   ├── strategyShape.ts    Runtime shape-checks of stored JSON (parseStrategy/parseRun)
│   ├── userData.ts         Load a user: store → reconcile, or seed samples w/ genuine paper runs
│   ├── lifecycle.ts        ★ transition(): the strategy state machine
│   ├── features.ts         REAL_TRADING = false feature flag
│   ├── usePaperRunner.ts   1-second interval: advances clock, steps all running runs; FEED singleton
│   ├── paperClock.ts       Wall clock, or dev-only ?paperSpeed=N accelerated clock
│   ├── ledger.ts           ★ Audit ledger: drafts from runs, SHA-256 chain, verifyChain, CSV
│   ├── useLedger.ts        Hook that appends ledger entries as strategies change (async queue)
│   ├── notifications.ts    Notifications derived from ledger entries
│   ├── route.ts            State ↔ hash URL, route guard, page titles
│   ├── propsFromUrl.ts     Query-string flags → AppProps
│   └── *.test.ts
│
├── data/
│   ├── instruments.ts      6 instruments (RELIANCE, TCS, INFY, HDFC BANK, ICICI BANK, WIPRO) + refPrice
│   └── mock.ts             4 sample strategies (seeded on a user's first sign-in)
│
├── lib/
│   ├── theme.ts            Design tokens C (colours), F (fonts), caps(), shadows
│   ├── format.ts           Indian number/₹ formatting, IST date/clock, Lehmer rng(), priceOf()
│   ├── session.ts          Demo session in localStorage (`nct.session`)
│   └── useMediaQuery.ts    Responsive hook (inline styles can't use @media)
│
├── components/
│   ├── Chrome.tsx          Top nav, broker pill, account menu, notifications panel, conn-lost banner
│   ├── ui.tsx              Primitives: Label, Eyebrow, Section, TextField, SelectField, Segmented,
│   │                         Toggle, Sentence, PrimaryBtn, LinkBtn, StatTile (unused), BackLink, Banner
│   └── Hoverable.tsx       HoverBtn / HoverDiv (hover styles + keyboard access)
│
└── screens/                Purely presentational; each takes `{ app }` only
    ├── Auth.tsx            Sign up / Log in (+ Wordmark)
    ├── BrokerFlow.tsx      BrokerSelect → BrokerOauth (mock) → BrokerDone
    ├── Strategies.tsx      Overview cards, summary bar, inline rename
    ├── Builder.tsx         Strategy builder, validation, paper-run controls, compliance rail (~1060 lines)
    ├── Monitor.tsx         Live Monitor: strategy picker, decision feed, position, intraday chart
    ├── Audit.tsx           Audit Log: list/grid, filters, integrity status, CSV export
    └── Settings.tsx        Profile, broker connection, security, notification prefs, danger zone

PROJECT.md   Long-form project overview + changelog (some counts slightly stale)
README.md    Short intro, run instructions, URL flags
builder.md   Deep-dive spec of the Strategy Builder and engine
errors.md    (untracked) Earlier read-only audit report: 46 findings, mostly fixed in "phases 1–6"
```

---

## 4. Architecture & core design pattern

### 4.1 "One hook, dumb screens"
- `useApp(props)` (`src/state/useApp.ts`) owns **all** state in a single `useState<AppState>`
  and returns a large flat **view-model** object (`type App = ReturnType<typeof useApp>`):
  pre-formatted labels, booleans (`isBuilder`, `canActivate`…), arrays of rows/options,
  and closures (`startPaper`, `togglePause`, `exportCsv`…).
- Screens receive `app` as their only prop and contain no business logic. This mirrors the
  original design mockup's `DCLogic` component.
- Updates go through `set(patch | fn)` (shallow merge), `editForm(fn)` (only if the selected
  strategy is a draft; also rewrites its spec via `specFromForm`), and `act(id, action)`
  (runs a lifecycle `transition`, stores the refusal reason in `notice`).

### 4.2 Layering
```
screens/  ──(app view-model)──  useApp.ts
                                   │ uses
         ┌─────────────────────────┼────────────────────────────┐
   lifecycle.ts            usePaperRunner.ts                useLedger.ts
   strategy*.ts            (setInterval 1s)                 ledger.ts (SHA-256)
   conditions.ts                  │                         notifications.ts
         │                        ▼
         └────────────►   engine/ (pure): paper.ts → evaluate.ts → indicators.ts
                                   sizing.ts, costs.ts, compliance.ts, market.ts
                                   feed.ts (MarketFeed ← FixtureFeed)
```
- `engine/` is **pure and deterministic**: time, market data and session state are passed in.
  Same inputs ⇒ identical events (tested).
- All persisted types are **plain JSON** (no Dates/functions/NaN; times are epoch ms) so they
  survive `localStorage` and could be sent to a future backend unchanged.

### 4.3 Runtime loop
`usePaperRunner` ticks every `RUNNER_MS = 1000`:
1. Advance `state.now` (wall clock, or `advanceClock` with `?paperSpeed=N` in dev which also
   jumps over closed-market periods).
2. `advanceRuns`: for each strategy with `status === 'paper_running'` step `paper`; with
   `status === 'live'` step `live`. If the run's cursor is > `GAP_MS` (2 min) behind and market
   time was missed → `applyGap` (offline policy) instead of catch-up.
3. When a paper run reaches its target days, `transition(…, 'paper_completed')` is the
   only path into `paper_complete`.

Other effects in `useApp`: strategies are saved throttled (`SAVE_MS = 3000`, flushed on
`pagehide`/unmount/owner change); `useLedger` appends new decisions after each strategy change;
URL hash is synced after every render (push vs replace); `popstate` drives state; Escape closes overlays.

---

## 5. Domain model

### 5.1 Conditions (`state/conditions.ts`)
```ts
type Timeframe = '1m' | '5m' | '15m' | '1h' | '1D'
type IndicatorId = 'price'|'volume'|'avg_volume'|'sma'|'ema'|'rsi'|'macd'|'bbands'|'supertrend'|'vwap'|'atr'|'stoch'
type ValueKind = 'price' | 'percent' | 'volume' | 'ratio'   // decides which operands are comparable

type IndicatorOperand = { kind:'indicator'; indicator: IndicatorId; params: Record<string,number>;
                          line?: string;  /* macd|signal|histogram, upper|middle|lower, k|d */
                          multiplier?: number }
type ValueOperand = { kind:'value'; value:number }
type Operand = IndicatorOperand | ValueOperand

type Comparator = 'crosses_above'|'crosses_below'|'is_above'|'is_below'
                | 'rises_by_pct'|'falls_by_pct'|'converges_with'

type Condition = { kind:'rule'; symbol; left:Operand; comparator; right:Operand; timeframe;
                   lookback?: number /* pct comparators */; tolerancePct?: number /* converges_with */ }
type CompareCondition = { kind:'compare'; symbol; symbol2; comparator:'rises_by_pct'|'falls_by_pct'; pct; timeframe }
type StrategyCondition = Condition | CompareCondition
type Join = 'AND' | 'OR'
```
- **Registries drive everything**: `INDICATORS` (label, short name, typed/ranged params, lines,
  `valueKind`, allowed timeframes — VWAP is intraday-only) and `COMPARATORS` (`event` = crosses,
  `pct`, `tolerance`). UI pickers, validation and sentences all read them.
- **Events vs states**: crosses are events (true only on the bar where the relation flips);
  others are states.
- Right operand must be a fixed value or an indicator of the **same `valueKind`**; `converges_with`
  only for price-scale left operands; pct comparators need a fixed % right value.
- `defaultRule(id, refPrice)` gives smart defaults (RSI → is below 30; Price → crosses above EMA(20);
  Volume → crosses above 2× avg volume; MACD → crosses above signal; …).
- `validateCondition` returns `Issue[]` keyed by field path (`left.period`, `right.value`…).
- `canonical()` key-sorts JSON; `hashJson` = 31-bit FNV-1a; `hash64` = 64-bit FNV-1a hex (BigInt).
- `conditionsSentence` / `conditionParts` produce `SentencePart[]` (`{t, pill}`) for the readable rule.

### 5.2 Strategy (`state/strategy.ts`)
```ts
type StrategySpec = {
  entryMode: 'condition' | 'immediate'      // 'immediate' exists in the model but not in the UI
  conditions: StrategyCondition[]           // max 3 (MAX_CONDITIONS)
  join: Join                                // ONE join for the whole strategy
  window: { start:'HH:MM'; end:'HH:MM'; days:number[] /* JS getDay, Mon–Fri */ } | null
  action: { side:'BUY'|'SELL'; symbol; sizing: {mode:'auto'} | {mode:'fixed'; qty} }
  exits: { takeProfitPct: number|null; stopLossPct: number|null }
  riskCeiling: number                       // max ₹ planned loss per trade (whole rupees)
  paperCapital: number                      // default 5,00,000 (not editable in UI)
}
type StrategyStatus = 'draft'|'paper_running'|'paper_complete'|'live'|'paused'
type Strategy = { id; name; spec; status; paper: PaperRun|null; live: PaperRun|null;
                  algoId: string|null; liveSource?: 'paper'|'direct'; createdAt; updatedAt }
```
- `specHash(spec) = hash64(spec)` — the name is **not** part of the hash.
- SELL = **intraday short-sell** (bought back by 15:15).
- `defaultSpec()`: RELIANCE price crosses above ₹2,850 daily, BUY auto, TP 4% / SL 2%, ceiling ₹5,000.
- `fastestTimeframe(spec)` = the evaluation cadence of the whole strategy.
- `strategySentence(spec)` = the full plain-English sentence.
- Pure helpers: `createStrategy`, `duplicateStrategy`, `renameStrategy` (any status),
  `updateSpec` (drafts only), `removeStrategy`/`canRemove` (no UI for delete/duplicate yet).

### 5.3 Engine records (`engine/types.ts`)
- `Bar {t,o,h,l,c,v}` (t = bar open time).
- `PaperRun { mode:'paper'|'live', specHash, targetTradingDays, tradingDaysCompleted,
  status:'running'|'complete'|'stopped', startedAt, cursor, checks, signals, rejections,
  seenEventBars (cross latch), skipDay, seq, events[], position, trades[] }`.
- `PaperEvent.kind`: `scan|signal|validation|sizing|compliance|fill|exit|reject|session|complete|gap`.
- `RejectReason`: `outside_window|square_off_window|position_open|risk_ceiling|qty_below_one|insufficient_capital|compliance|no_quote`.
- `ExitReason`: `take-profit|stop-loss|square-off|manual_exit|gap_exit`.
- `PaperTrade` carries gross/costs/net P&L and optional `flag:'ceiling_exceeded_by_gap'`.

---

## 6. The engine in detail (`src/engine/`)

### 6.1 Market calendar (`market.ts`) — IST, UTC+05:30
- Open 09:15, close 15:30 (375 one-minute bars). **No new entries from 15:00**
  (`SQUARE_OFF_WINDOW_MIN`); **forced square-off at 15:15** (`FORCE_CLOSE_MIN`).
- Weekdays only, minus a **stub** `HOLIDAYS` set (2026–Jan 2027; not official).
- Helpers: `istDayStart`, `istTime`, `istParts`, `isTradingDay`, `isMarketOpen`,
  `nextTradingDay`, `previousTradingDay`, `nextMarketOpen`, `tradingDaysBetween`.

### 6.2 Market data (`feed.ts`)
```ts
interface MarketFeed {
  getBars(symbol, timeframe, count, atTime): Bar[]   // ONLY COMPLETED bars; '1D' excludes today before 15:30
  getQuote(symbol, atTime): number | null            // null when market closed
}
```
`FixtureFeed`: each (symbol, trading day) gets an independent seeded 1-minute random walk
(FNV string seed + Lehmer `rng`) around the instrument's `refPrice` with slow sinusoidal drift,
U-shaped volume and occasional volume spikes. Higher timeframes are aggregated; LRU caches for
minute paths (96 days) and daily history. One app-wide singleton: `FEED` in `usePaperRunner.ts`.

### 6.3 Indicators (`indicators.ts`)
All return a `Series = (number|null)[]` aligned to bars, `null` during warm-up.
SMA; EMA (seeded with SMA); RSI & ATR (Wilder smoothing); MACD (line/signal/histogram);
Bollinger (population SD); SuperTrend; VWAP (resets each IST day); Stochastic %K/%D;
volume / average volume. `warmupBars()` gives bars needed; `historyFor(cond)` in paper.ts
fetches `max(4×warmup, warmup+30) + lookback` bars so EMA/RSI seeds settle.

### 6.4 Evaluation (`evaluate.ts`)
- `explainCondition` → `{pass, text}` e.g. *"RSI(14) was 28.4, below your 30."*
- Crosses compare bar i-1 vs i; pct comparators measure over `lookback` bars; converges = |L−R| ≤ tol% of close; compare-mode compares one-bar % moves of two symbols.
- `explainEntry(spec, ctx)` applies the single AND/OR join. Each condition is judged on the last
  **completed** bar of **its own timeframe**. **Cross latch**: an event already seen on the same bar
  time (`seenEventBars`) is not counted again (prevents re-firing on faster evaluations or after a stop-out).

### 6.5 Stepping a run (`paper.ts`)
`stepPaperRun(run, spec, feed, now, {session, algoId})` walks minute-by-minute from `cursor` to `now`:
- Skips non-trading days and closed hours. At 09:15 emits "Market open". At 15:30 `closeDay`:
  counts a trading day only if the run started before that session's open and the session wasn't
  interrupted (`skipDay`); a paper run completes at `max(targetTradingDays, MIN_PAPER_DAYS=3)` days.
- Every minute: **checkExits** on the just-closed 1-min bar — stop/target touched via high/low;
  a bar opening past a level fills at the open (gap); **stop wins ties**; then square-off at 15:15.
- On **evaluation minutes** (every N minutes of the fastest timeframe; daily-only strategies at
  09:16 `DAILY_EVAL_MIN`) runs the pipeline:
  **Scan → Signal → Validation (time window, square-off window, one position/no pyramiding)
  → Sizing → Compliance → Simulated fill**. Every rejection becomes a `reject` event with a reason.
- Fill = quote ± 0.05% slippage; stop/target set as % from the fill price.
- Storage bounds: keep last `MAX_SCAN_EVENTS = 200` scans, total `MAX_RUN_EVENTS = 2000`.
- `applyGap` (offline policy, **no backfill**): one `gap` event, closes open position at first
  available price (`gap_exit`), marks the interrupted session as not counted, sets cursor = now.
- `closeOutPosition(…, 'manual_exit')` used by pause/edit/deactivate-all.
- `buildReport(run)` → trades, win rate, net P&L, avg/trade, max drawdown, worst trade,
  `smallSample` (< 10 trades) and `verdict: 'ready'|'net_loss'|'no_signals'|'too_few_days'`.

### 6.6 Sizing (`sizing.ts`) — the risk ceiling bounds the **planned** worst-case loss
- With stop: `qty × |entryFill − exitFillAtStop| + round-trip costs` (both legs' slippage).
- Without stop: `qty × entryFill + costs` (the whole position).
- `maxQtyWithin` = binary search for the largest qty fitting the ceiling.
- **Auto**: `floor(maxQty × min(1, avgATR20 / currentATR14))` (shrinks size when volatility is above average).
- **Fixed**: rejected (never silently resized) if planned loss > ceiling.
- Then capital check vs `paperCapital`. Gaps through the stop can still exceed the ceiling → trade flagged.

### 6.7 Costs (`costs.ts`) — labelled ASSUMPTIONS
Slippage 0.05%; brokerage min(₹20, 0.03%); STT 0.025% sell-side; exchange 0.00297%; SEBI 0.0001%;
stamp 0.003% buy-side; GST 18% on brokerage+exchange+SEBI. Total = sum of rounded parts.

### 6.8 Compliance (`compliance.ts`)
`preTradeChecks(ctx)`: paper mode → all "simulated" + Algo-ID "n/a (paper)", always ok.
Live mode → Broker account active, Static IP whitelisted, 2FA valid, Algo-ID attached (all from
`SESSION_FIXTURE`, broker flag driven by the "connection lost" state).

---

## 7. Strategy lifecycle (`state/lifecycle.ts`)

```
draft ──start_paper──► paper_running ──(engine) paper_completed──► paper_complete ──activate──► live ⇄ paused
  ▲          │stop_paper (discards run)                                │edit                    │edit (from live)
  └──────────┴─────────────────────────────────────────────────────────┴────────────────────────┘
draft ──go_live (REAL_TRADING only; skips paper)──► live
```
- `transition(strategy, action, ctx)` is **pure**; refused actions return `{ok:false, reason}`.
- `isLocked`: spec edits refused while `paper_running | live | paused`.
- `canStartPaper`: draft + no validation errors.
- `canActivate`: completed paper run, `paper.specHash === specHash(spec)`, ≥ required days, no errors.
  Issues a unique Algo-ID `NCT-####-XX` and creates a `live` run (`liveSource:'paper'`).
- `canGoLive` (direct, real orders): draft only, no errors, broker connected, and `REAL_TRADING`
  (currently `false` ⇒ button shown disabled with explanation). Drops any paper run, `liveSource:'direct'`.
- `pause` closes an open position (`manual_exit`); `resume` continues flat from now (no catch-up).
- `edit` from live: closes position, stops live run, back to draft but **keeps the paper run**, so
  restoring the tested spec can re-activate. A draft whose kept paper run hash differs shows "Paper run (outdated)".
- `reconcileStatus` repairs loaded data whose status isn't backed by its runs (e.g. live without a
  verified paper run unless `liveSource === 'direct'`).

---

## 8. Validation layers

1. **Field level** (`condEdit.draftIssues`): half-typed numeric text (kept in `CondDraft.text`) +
   `validateCondition`. Blocks paper run/go-live.
2. **Whole spec** (`strategyValidate.validateSpec` → `SpecIssue{path, severity}`):
   - Errors: > 3 conditions, none in condition mode, unlisted symbols (exact match against
     `INSTRUMENTS`), fixed qty < 1, TP/SL outside 0.01–100%, capital ≤ 0, ceiling ≤ 0 / non-integer /
     > capital, bad HH:MM, end ≤ start, window outside 09:15–15:15, no days / non-weekday.
   - Warnings: two crosses AND-ed (rare), daily-only = one check per day at 09:16 (and window
     conflicts), mixed timeframes, and always "positions are intraday and close at 15:15".
3. **Storage** (`strategyShape.parseStrategy/parseRun`): runtime type/range checks on load; drafts may
   hold placeholder zeros, other statuses must be runnable.

---

## 9. Persistence (`localStorage`)

| Key | Content |
|---|---|
| `nct.session` | `{name, email, broker, connectionLost?, connectedAt?}` — demo only, **not auth** |
| `nct.strategies:<email>` | `{version: 1, strategies: Strategy[]}` (email trimmed+lowercased) |
| `nct.strategies.backup:<email>[.<ts>]` | Unreadable or newer-version data set aside, never destroyed |
| `nct.ledger:<email>` | `{version: 1, entries: LedgerEntry[], cursors}` |
| `nct.ledger.backup:<email>` | Unreadable ledger copy |
| `nct.notifs.read:<email>` | Epoch ms; notifications at/before it are read |
| `nct.strategies` (legacy) | Old shared key, migrated once into the first user who signs in |

All access goes through guarded helpers (`storageOf`) — private mode/full quota degrade to
"not saved" + a visible banner, never a crash. Email change moves all keys (`moveUserData`);
delete-account removes them (`removeUserData`). First sign-in seeds samples
(`userData.seedSamples`): RELIANCE MA Cross, TCS Oversold Bounce, WIPRO Volume Spike get
**genuine completed paper runs** computed by the engine over the last 3 sessions; ICICI Band
Reversion is a draft.

---

## 10. Audit ledger (`state/ledger.ts`, `useLedger.ts`)

- Separate from strategy objects; **append-only, per user**. Stopping/editing/deleting a strategy
  never alters it.
- `collectDrafts(prev, next, cursors)` (pure): turns new run events (past a per-run cursor keyed
  `strategyId|mode|startedAt`) and status changes into `LedgerDraft`s.
  Types: `signal, rejection, fill, exit, manual_exit, gap_exit, gap, paper_start, paper_stop,
  paper_complete, activation, pause, resume, edit`. **Scans/validation/sizing/compliance are not
  logged.** A rejection repeating the previous one (same reason, nothing in between) is coalesced
  together with its signal.
- `appendToLedger`: each entry `{seq, ts, mode, strategyId, strategyName, type, symbol, qty, price,
  reason, prevHash, hash}` where `hash = SHA-256(canonical JSON of entry incl. prevHash)`; genesis
  prevHash = 64 zeros. Without `crypto.subtle`, hash = `"unchained"`.
- `verifyChain` recomputes everything, reports `verified | broken at #n | unchained`.
  Known limit: truncating newest entries is undetectable without a server copy.
- `useLedger` serialises async appends through a promise queue, saves, re-verifies.
- `ledgerCsv` exports `seq, timestamp_utc, mode, strategy_id, strategy, symbol, type, qty, price,
  reason, order_ref_simulated (PAPER-n / SIM-n), prev_hash, hash`.
- `notifications.ts`: newest 20 notable entries (fills, exits, rejections, gaps, pauses, paper
  complete, activation) → in-app notifications; unread = `ts > readAt`; filtered by Settings prefs.

---

## 11. Navigation & routing (`state/route.ts`)

- State machine: `stage: 'login'|'signup'|'broker'|'app'`, `brokerStep: 'select'|'oauth'|'done'`,
  `screen: 'strategies'|'builder'|'monitor'|'audit'|'settings'`. **No landing page.**
- Hash URLs: `#/login`, `#/signup`, `#/broker`, `#/broker/authorise`, `#/broker/connected`,
  `#/strategies`, `#/builder/<id>`, `#/monitor/<id>`, `#/audit`, `#/settings`.
- `guardRoute`: signed-out → login; signed-in on auth forms → app (or broker if not linked);
  app requires a linked broker; unknown strategy id → `#/strategies`; later broker steps need a pick.
- First load priority: URL hash → dev-only `?stage=` → saved session → login.
- Completed forms (login, signup, broker hand-off) use `replaceState` so Back doesn't return to them.
- `titleFor(route)` sets `document.title`.

### URL flags (`propsFromUrl.ts`, `paperClock.ts`)
`?empty=1` zero-data variant (no store reads/writes) · `?offline=1` broker down · `?ghost=0` hide
ghost numerals · `?pills=0` plain sentences · dev-only `?stage=…` and `?paperSpeed=N`
(e.g. 600 ⇒ a 3-day paper run in ~2 minutes).

---

## 12. Screens (what the user sees)

- **Auth**: sign up (name optional, email, password ≥ 6, confirm, 3-bar strength meter) → broker
  connect (step 2 of 2). Log in accepts any valid email + non-empty password and goes straight to app.
- **Broker flow**: pick Zerodha / Upstox / Fyers → mock OAuth (client ID, password, 6-digit TOTP)
  → connected summary. Entirely simulated.
- **Strategies**: summary (live net P&L, live trades, win rate), cards grouped Deployed vs rest, status
  chip, sentence, net P&L, 15-min sparkline, inline rename, "New strategy" (creates a draft).
- **Builder**: name; Step 1 up to 3 condition cards (left operand · comparator · right operand ·
  timeframe, params, lines, multiplier, lookback/tolerance, "Compare two stocks" on card 1, symbol
  autocomplete with LTP), single AND/OR, optional time window; Step 2 BUY / SHORT-SELL, symbol
  (auto-filled from condition 1), Auto-size or Fixed qty; Step 3 optional TP/SL; risk ceiling with
  presets ₹1k–25k; live preview sentence; errors/warnings; actions (Start/Stop paper run, Activate,
  Go live now [disabled], Edit); paper progress + report (plain text for now); read-only compliance
  rail. Locked unless draft.
- **Live Monitor**: dropdown of strategies with runs; bar with Algo-ID, last check, pause/resume;
  decision feed (last 40 run events, newest first); position card (Long/Short/Flat, realised vs
  unrealised, entry, LTP); intraday SVG chart with entry marker; market open/closed text.
- **Audit Log**: ledger rows (Timestamp, Mode, Symbol, Event, Decision Executed/Rejected/Logged, Qty,
  Checks, Order ref); integrity status; filters (date, decision, mode, symbol); list/grid; CSV export.
- **Settings**: edit profile (moves stored data on email change), broker info & disconnect (persisted;
  pauses all live), demo password change, notification prefs, Deactivate all, Delete account (type DELETE).

Design language: warm off-white `#f1efe9`, ink `#15150f`, lime accent `#d8f533`, uppercase
micro-labels, large "ghost" numerals, pill-highlighted sentence values, Indian digit grouping
(`₹12,34,567`). Responsive via `useMediaQuery` breakpoints (~900–1100 px).

---

## 13. Tests (`*.test.ts`, Vitest, 13 files / 223 tests)

`conditions`, `condEdit` (model, validation, sentences, hashing, editor ops) · `route` (round trips,
guard) · `strategy` (hash, helpers, store, validateSpec) · `engine/indicators` (hand-computed values,
evaluator) · `engine/paper` (calendar, signals, every rejection, exits, sizing, costs, compliance,
deterministic replay, 3-day run + report) · `lifecycle` · `goLive` · `userData` (per-user store, samples,
Algo-ID reconcile) · `controls` (manual exits, offline gap) · `ledger` (coalescing, chain, tamper
detection, CSV) · `truth` (notifications, labels, wording) · `useApp` (initial state, routes, session).
No component/DOM tests and no e2e tests in the repo.

---

## 14. Conventions to follow when changing code

- Keep `engine/` **pure**: never read `Date.now()`, `Math.random()` or storage there; pass `now`/feed in.
- Keep persisted/spec types **plain JSON**; update `strategyShape.ts` when adding fields, bump
  `STORE_VERSION`/`LEDGER_VERSION` for incompatible changes.
- Add indicators/comparators via the **registries** in `conditions.ts` (+ `indicatorSeries`,
  `warmupBars`, `defaultRule`), not by special-casing UI.
- Anything that changes trading behaviour belongs in `StrategySpec` (so it changes `specHash` and
  invalidates the paper run); metadata (name) does not.
- Screens stay presentational; add derived values/handlers to the `useApp` view-model.
- Formatting only through `lib/format.ts` (₹, Indian grouping, IST); IST/timeframe constants only in
  `engine/market.ts`; cost rates only in `engine/costs.ts`.
- Styling: inline styles with tokens from `lib/theme.ts` (not Tailwind).
- Never silently resize or drop: rejections/backups always carry a human-readable reason.

---

## 15. Known limitations / not built yet

- No backend/DB; no real auth (session is plain localStorage); password change/reset are UI-only.
- No real broker integration or order placement; `REAL_TRADING = false`; live = simulated fills.
- No real market data (synthetic `FixtureFeed`); stub holiday calendar; cost rates are assumptions.
- Runs advance only while the tab is open (gaps logged, never backfilled).
- Ledger lives in one browser — truncation of latest entries is undetectable.
- No UI to delete/duplicate strategies; paper capital not editable; `entryMode:'immediate'` unused in UI.
- Paper-run validation/progress/report are plain text pending a UI pass.
- Notifications are in-app only. Tailwind wired but unused. `StatTile` in `ui.tsx` is unused
  (PROJECT.md says it was removed — it wasn't).
- PROJECT.md's test count (215/12) is stale; actual is 223/13.

## 16. Planned next steps (from PROJECT.md)
1. UI pass for paper-run validation/progress/report.
2. Backend (Node/Express or FastAPI) + PostgreSQL for users, strategies, audit log.
3. Real auth (JWT/OAuth) + broker OAuth (Zerodha Kite Connect first).
4. A Kite `MarketFeed` implementation and real order placement (flip `REAL_TRADING`).
5. Official NSE holiday calendar; broker-specific cost tables.
6. Playwright e2e tests + CI.
