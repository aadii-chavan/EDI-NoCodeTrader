# NoCodeTrader: Project Overview

> A no-code, plain-English strategy builder for **retail algorithmic trading in India**.
> Users build a trading rule from dropdowns, read it back as one sentence, validate it with
> a **paper run** (the real rule logic on live-style market data with simulated fills),
> activate it only after a completed paper run of that exact strategy, and then monitor and
> audit every decision the engine makes.

**Status:** Front-end prototype with a real, pure rule engine. The engine (`src/engine/`)
evaluates every indicator and condition, sizes, checks and simulates fills deterministically.
Market data comes from a **fixture feed** behind a `MarketFeed` interface; broker connections
and sessions are mocked. Strategies persist in `localStorage`. There is no backend, database,
real broker API or real authentication yet.

*Last updated: 7 Dec 2026*

---

## 1. Tech stack

| Layer | Technology | Version |
| --- | --- | --- |
| UI library | React (function components + hooks) | 19.2 |
| Language | TypeScript (strict, bundler mode) | ~6.0 |
| Build tool / dev server | Vite + `@vitejs/plugin-react` | 8.3 / 6.1 |
| Styling | Inline style objects driven by design tokens (`src/lib/theme.ts`); Tailwind CSS v4 installed via `@tailwindcss/vite` for new work | 4.3 |
| Unit tests | Vitest | 5.1 |
| Linting | oxlint (react, typescript, oxc plugins; `rules-of-hooks` = error) | 1.81 |
| Fonts | Google Fonts: **Outfit** (display), **Manrope** (body), **JetBrains Mono** (numbers/IDs) | — |
| Charts | Hand-built inline **SVG** polylines (no chart library) | — |
| Routing | Hash URLs mirrored from app state (`src/state/route.ts`); no router dependency | — |
| Persistence | `localStorage`: demo session (`nct.session`) and strategies (`nct.strategies`, versioned) | — |
| Runtime deps | Only `react` + `react-dom` | — |

**Scripts**

```bash
npm install
npm run dev      # Vite dev server
npm run build    # tsc -b && vite build
npm run lint     # oxlint
npm test         # vitest run
npm run preview  # serve the production build
```

**Build health (verified 7 Dec 2026):** `tsc -b` passes · `oxlint` 0 warnings ·
`vitest` 157/157 tests pass (7 files) · `vite build` succeeds (JS 432 kB / 123 kB gzip, CSS 9 kB).

---

## 2. Architecture

```
src/
├── main.tsx                 Entry: reads URL flags → <App {...props}/>
├── App.tsx                  Picks which screen/flow to render from app state
├── index.css                Fonts, Tailwind import, base styles, keyframes (fadein, blip)
├── state/
│   ├── useApp.ts            ★ ALL app state + derived view-model (single hook)
│   ├── types.ts             AppState, AppProps, CondDraft, Stage, Screen, BrokerStep…
│   ├── conditions.ts        ★ Operand-based condition model: types, indicator/comparator
│   │                        registries, defaults, validation, sentence generator, canonical hash
│   ├── condEdit.ts          Editor helpers: draft ↔ condition, numeric field text, pickers
│   ├── strategy.ts          ★ StrategySpec / Strategy, specHash, sentence, pure helpers
│   ├── strategyValidate.ts  validateSpec(): whole-strategy errors + warnings
│   ├── strategyStore.ts     StrategyRepo: guarded, versioned localStorage + in-memory
│   ├── strategyForm.ts      Builder form ↔ StrategySpec
│   ├── lifecycle.ts         ★ transition(): draft → paper_running → paper_complete → live ↔ paused
│   ├── usePaperRunner.ts    Steps running paper/live runs; shared FixtureFeed
│   ├── paperClock.ts        Wall clock, or dev-only ?paperSpeed=N simulated clock
│   ├── route.ts             State ↔ hash URL, route guard, page titles
│   ├── propsFromUrl.ts      Query-string → AppProps (variants / debug flags)
│   └── *.test.ts            conditions, condEdit, route, strategy, lifecycle
├── engine/                  ★ Pure, deterministic engine (no clock, randomness or storage)
│   ├── types.ts             Bar, PaperRun, PaperEvent, PaperPosition, PaperTrade
│   ├── indicators.ts        12 indicators as bar-aligned series with warm-up nulls; warmupBars()
│   ├── evaluate.ts          evaluateCondition / evaluateEntry with plain-English reasons
│   ├── market.ts            IST session, stub holidays, square-off window, trading days
│   ├── feed.ts              MarketFeed interface + deterministic FixtureFeed
│   ├── sizing.ts            Explainable risk/ATR sizing
│   ├── costs.ts             Slippage + labelled cost assumptions
│   ├── compliance.ts        Pre-trade checks shared by paper and live
│   ├── paper.ts             createPaperRun, stepPaperRun, buildReport
│   └── *.test.ts            indicators/evaluator, paper engine
├── data/
│   ├── instruments.ts       The instrument list (only source for symbol validation)
│   └── mock.ts              Sample strategies (as Strategy objects) + notifications
├── lib/
│   ├── theme.ts             Design tokens: colours (C), font families (F), shadows, caps()
│   ├── format.ts            rng() Lehmer PRNG, inr() Indian rupee grouping, priceOf()
│   ├── session.ts           load/save/clearSession (guarded localStorage), nameFromEmail()
│   └── useMediaQuery.ts     Responsive hook (inline styles can't use @media)
├── components/
│   ├── Chrome.tsx           Top nav bar, account menu, notification panel, connection-lost banner
│   ├── ui.tsx               Primitives: Label, Eyebrow, Section, TextField, SelectField,
│   │                        Segmented, Toggle, Sentence, PrimaryBtn, LinkBtn, BackLink, StatTile
│   └── Hoverable.tsx        HoverBtn / HoverDiv (hover styles + keyboard access for clickable cards)
└── screens/
    ├── Landing.tsx          Marketing site
    ├── Auth.tsx             Sign up / Log in
    ├── BrokerFlow.tsx       Broker select → OAuth → Connected
    ├── Strategies.tsx       Strategies overview
    ├── Builder.tsx          Strategy Builder + validation, paper run, lifecycle + compliance rail
    ├── Monitor.tsx          Live Monitor (strategy dropdown)
    ├── Audit.tsx            Audit Log (list/grid, filters, CSV export)
    └── Settings.tsx         Account & Settings
```

**Design pattern:** one central hook (`useApp`) owns all state and returns a flat, ready-to-render
view-model (labels, booleans, click handlers). Screens are purely presentational and receive
`app` as their only prop. This was ported 1:1 from the design mockup's `DCLogic` component.

### Navigation and routing

- `stage`: `landing` → `signup` / `login` → `broker` (`select` → `oauth` → `done`) → `app`
- `screen` (inside `app`): `strategies` · `builder` · `monitor` · `audit` · `settings`
- `route.ts` maps state to a hash URL, and each page gets its own browser-history entry:

  | URL | Page |
  | --- | --- |
  | `#/` | Landing |
  | `#/signup`, `#/login` | Auth forms |
  | `#/broker`, `#/broker/authorise`, `#/broker/connected` | Broker onboarding |
  | `#/strategies`, `#/builder`, `#/monitor`, `#/audit`, `#/settings` | App screens |

- **Back / forward / refresh / deep links work.** The URL is pushed on navigation. Leaving
  the login form, sign-up form or broker hand-off *replaces* that history entry, so Back
  never drops you onto a form you've already completed.
- **Route guard:** signed-out visitors are sent to log in; signed-in users skip the auth
  forms; a new account must connect a broker before the app opens; the later broker steps
  need a broker picked first.
- **First load priority:** URL hash → explicit `?stage=` (debug override) → saved session
  (app) → landing.
- Page `<title>` follows the route (e.g. "Live Monitor · NoCodeTrader").
- Hash URLs (not paths) so the build runs on any static host without rewrite rules.

**Runner clock:** `usePaperRunner` ticks every second. It advances the clock (wall-clock time,
or with the dev-only `?paperSpeed=N` a clock N× faster that skips closed-market periods) and
steps every running paper run and live run through the engine. The Live Monitor feed,
position, P&L and charts are derived from those runs, so nothing is scripted. The engine emits
nothing outside market hours.

**Determinism:** the engine is pure (time, market data and session are passed in) and the
fixture feed is seeded per symbol and day, so the same inputs always replay to identical
events. The landing page's illustrations use the seeded Lehmer PRNG.

---

## 3. Features completed

### 3.1 Landing / marketing page (`Landing.tsx`)
- Sticky header with wordmark (scrolls to top). Signed out: **Log in / Get started**.
  Signed in: **Log out / Open dashboard**
- **Hero**: "Algo trading for Indian retail traders", with a product preview card
  (plain-English rule sentence + backtested equity curve)
- **Broker strip**: Zerodha (Kite Connect), Upstox (API v2), Fyers (API v3); funds never held
- **Problem** section: 3 problem cards
- **How it works**: 4 steps (Define → Backtest → Activate → Monitor & review), each with a
  mini visual that mirrors the real screen
- **Core features** grid, **Numbers** band, dark **Compliance** section (static IP, 2FA,
  Algo-ID tagging, 5-year hash-chained audit log)
- **Risk disclaimer**, final CTA, footer with in-page links (How it works, Compliance,
  Risk disclaimer, Log in/Dashboard)
- Responsive: switches to a narrow layout via `useMediaQuery`

### 3.2 Authentication (`Auth.tsx`), demo only
- **Sign up**: name, email, password, confirm password
  - Live **password strength meter** (3 bars; Weak / Fair / Strong; hints)
  - Validation with visible errors: valid email, password ≥ 6 chars, passwords match
  - Name is optional; if left blank it's derived from the email ("test.user@…" → "Test User")
  - On submit: saves the session, then goes to broker connection (step 2 of 2)
- **Log in**: email + password (any password works in the demo), then straight into the app
- Real `<form>`s: **Enter submits**; correct `type` / `autocomplete` attributes
- "Forgot password?" explains that reset needs the (not yet built) account server
- "Back to home" link and clickable wordmark return to the landing page
- Session saved to `localStorage` (`name`, `email`, `broker`). A refresh keeps you signed in.
  **Not real auth.**

### 3.3 Broker onboarding (`BrokerFlow.tsx`)
1. **Select broker**: Zerodha / Upstox / Fyers cards.
   New accounts see "Step 2 of 2 · required" and a **Log out** link.
   When reached from Settings, there's a **Back to settings** link instead.
2. **OAuth mock**: broker login URL shown, with client ID, password and **TOTP/2FA** fields.
   Validated (all required; TOTP must be 6 digits, non-digits stripped, so pasting works).
   **Choose a different broker** back link.
3. **Connected**: read-only compliance summary (masked account, connected-at time,
   static-IP whitelist verified, 2FA active), then **Continue to dashboard**.
   Connecting clears any "connection lost" state and records the broker in the session.

### 3.4 App chrome (`Chrome.tsx`)
- Clickable wordmark → Strategies
- Top nav: Strategies · Strategy Builder · Live Monitor · Audit Log (scrolls horizontally on
  narrow screens)
- Broker status pill (connected / down) with masked account `XXXX-4471`
- **Account menu** (avatar): name + email, Account & settings, Audit log, **Log out**
- **Notifications panel**: 5 sample notifications, unread badge, mark all read, action buttons
- Panels close on **outside click** and **Escape**; icon buttons have accessible labels
- **Connection-lost banner** with Reconnect

### 3.5 Strategies overview (`Strategies.tsx`)
- Summary bar: live net P&L (simulated fills), live trades, live win rate, all from live runs
- One card per stored strategy, grouped as **Deployed** (Active / Paused) and the rest, with
  the plain-English rule sentence, net P&L of its run, a price sparkline, a status chip (Draft /
  Paper run / Paper done / Active / Paused) and **inline rename** (allowed in any status)
- Click (or **Enter / Space** when focused): draft or paper stage → Builder with that
  strategy's own spec; Active/Paused → Live Monitor on that strategy
- **"New strategy" creates a new draft**; empty-state variant
- First visit seeds 4 samples: RELIANCE MA Cross and TCS Oversold Bounce (live), WIPRO Volume
  Spike (paused), ICICI Band Reversion (draft). Live/paused samples get a live run from the
  latest session so the monitor has history

### 3.6 Strategy Builder (`Builder.tsx`), the core feature
- "All strategies" back link
- **Strategy name** (optional; defaults to `<SYMBOL> strategy`; metadata, not part of the spec hash)
- **Step 1: When this happens (entry)**
  - Up to **3 conditions** joined by **one AND / OR** for the whole strategy
  - Each condition = **left operand · comparator · right operand** on a **timeframe**
    (1 min, 5 min, 15 min, 1 hour, Daily)
  - **Indicators** (registry in `conditions.ts`): Price, Volume, Average volume, SMA, EMA, RSI,
    MACD (MACD/signal/histogram lines), Bollinger Bands (upper/middle/lower), SuperTrend,
    VWAP, ATR, Stochastic (%K/%D), each with typed, range-checked parameters
  - **Comparators**: crosses above / below (events), is above / below (states),
    rises / falls by % (with a look-back in bars), **converges with** (within a % tolerance)
  - **Right operand**: a fixed value (₹ for price-scale, 0–100 for RSI-like, shares for volume)
    or another indicator on the same scale (optionally × a multiplier)
  - **Compare two stocks** (condition 1 only): stock A outperforms / underperforms B by X%
  - Per-field validation with inline errors; smart defaults per indicator; the last rule is
    remembered per indicator when switching back
  - **Stock symbol autocomplete** (ticker or company name, with LTP); closes on click-away
  - **Time window**: start/end time + weekday toggles
- **Step 2: Action**: BUY / SELL, symbol auto-filled from condition 1 (must be listed),
  position size = **Auto-size** (risk ceiling and ATR based) or **Fixed quantity**
- **Step 3: Exit rules (optional)**: take-profit % and stop-loss %, each toggleable; they
  apply whether or not the panel is shown
- **Risk ceiling**: max ₹ per trade, presets ₹1k / 2.5k / 5k / 10k / 25k, % of capital note
- **Plain-language preview** sentence generated from the condition model, updated live
- **Whole-strategy validation** (`validateSpec`): errors block a paper run (unlisted symbols,
  quantity, exits, risk vs capital, time window, …); warnings explain behaviour (AND-ed crosses,
  daily-only checks, mixed timeframes)
- **Paper run**: Start / Stop paper run, live progress (day N of 3, checks, signals,
  rejections, trades) and a report when complete (win rate, net P&L after costs, average per
  trade, max drawdown, worst trade, small-sample note, verdict: ready / net_loss / no_signals /
  too_few_days). Shown as plain text until the UI pass
- **Activation** needs a complete paper run whose spec hash matches the current spec; each
  live strategy gets its own Algo-ID
- **Compliance rail** (read-only): broker account, static IP, 2FA, Algo-ID (issued on activation)
- **Lifecycle**: draft → paper run → paper complete → live ↔ paused. Fields are locked during a
  paper run and while live/paused; **Edit Strategy** returns to draft and keeps the paper run,
  so restoring the tested spec can re-activate
- Responsive: compliance rail stacks under the form below 1000 px; condition fields wrap

### 3.7 Live Monitor (`Monitor.tsx`)
- "All strategies" back link
- **Strategy dropdown**: every strategy with a paper or live run, with symbol and status
- Strategy bar: name, sentence, Algo-ID (or "n/a (paper)"), last-check time; **pause / resume**
  for live strategies (paper runs are stopped from the builder); "Open in builder"
- **Decision feed** from the run's `PaperEvent`s: Market open/close, Scan (with the reason, e.g.
  "RSI(14) was 28.4, below your 30"), Signal, Validation, Sizing, Compliance, Order, Exit and
  every Rejected event
- **Position card** from `PaperPosition` (qty, entry price, last price, net P&L after costs
  including unrealised) and an **intraday chart** of the last session with the entry marked
- Empty state; single-column layout below 900 px

### 3.8 Audit Log (`Audit.tsx`)
- Every fill, exit and rejection from paper and live runs, newest first, each with its
  written reason and a **mode** (`paper` / `live`)
- Rejection reasons: outside time window, square-off window (15:00–15:30), duplicate guard
  (30 s), position already open, risk-ceiling breach, quantity below one share, not enough
  capital, failed pre-trade check
- **Filters**: date (from the data), decision, symbol, plus clear. Filters move above the table
  below 1100 px
- **List view** (expandable rows with mode, strategy, decision, reason, order, Algo-ID) and
  **Grid view**
- **Export CSV** of the filtered rows (`nocodetrader-audit-log.csv`); empty state

### 3.9 Account & Settings (`Settings.tsx`)
- "Back to <previous screen>" link
- **Profile**: name / email, **Edit profile** (inline form, validated, saved to the session),
  **Log out**
- **Broker connection**: summary, connect another broker, **disconnect with confirmation**
  (marks the connection lost and pauses all strategies)
- **Security**: **Change password** (inline form: current / new / confirm, validated; demo
  only, nothing is stored), 2FA "Always on · verified"
- **Notification preferences**: trade executed / signal rejected / strategy paused toggles
- **Danger zone**: **Deactivate all** strategies; **Delete account** (type `DELETE` to arm;
  clears the session and returns to sign up)

### 3.10 Variants / debug flags (`propsFromUrl.ts`)
| Param | Effect |
| --- | --- |
| `?stage=landing\|signup\|login\|broker\|app` | Open on that flow when the URL has no `#/…` route (overrides saved session; dropped from the URL afterwards) |
| `?empty=1` | Zero-data Strategies / Monitor / Audit |
| `?offline=1` | Start with the broker session down |
| `?ghost=0` | Hide ghost numerals behind stat tiles |
| `?pills=0` | Plain sentences without value pills |
| `?paperSpeed=N` | Dev only: run paper/live strategies N× faster, skipping closed-market hours |

### 3.11 Design system
- Warm off-white palette (`#f1efe9` bg), ink `#15150f`, **lime accent `#d8f533`**, semantic
  positive/negative P&L colours
- Uppercase micro-labels (`caps()`), large ghost numerals, pill-style sentence values
- Indian number formatting throughout (`₹12,34,567`)

### 3.12 Tests
- `conditions.test.ts` + `condEdit.test.ts`: condition model, validation, sentences, hashing,
  editor helpers
- `route.test.ts`: every route ↔ hash round trip, unknown hashes, and the guard rules
- `strategy.test.ts`: spec hash, pure helpers, the store, whole-spec validation
- `engine/indicators.test.ts`: every indicator against hand-computed values; evaluator
- `engine/paper.test.ts`: calendar, signals, every rejection, exits, sizing, costs,
  compliance, deterministic replay, a 3-day run and its report
- `lifecycle.test.ts`: transitions, re-activation by spec hash, locking, form ↔ spec,
  paper clock, runner
- 157 tests, all passing

---

## 4. Domain / compliance concepts modelled
(Modelled on India's SEBI retail algo-trading framework.)
- **Algo-ID** tagging on every order
- **Static IP whitelisting**
- **Mandatory 2FA / TOTP**, with a fresh session each trading day and daily broker session expiry
- **Pre-trade checks** (4): broker account active, IP whitelisted, 2FA valid, Algo-ID attached
- **Risk controls**: per-trade ₹ ceiling (reject, never silently resize), ATR-adjusted sizing,
  duplicate-signal guard (30 s), one open position per strategy, run-time windows, intraday
  square-off block (15:00) and forced square-off (15:15)
- **Paper trading before live**: at least 3 full trading days on paper, bound to the exact spec
- **Append-only audit log** with 5-year retention and reasoning for every decision

---

## 5. Git history

| Commit | Date | Summary |
| --- | --- | --- |
| `40fb90d` | 23 Sep 2026 | Initial app: all screens, state, mock data, design tokens |
| `bba39a2` | 23 Sep 2026 | Strategies page rework (grouping, rename) |
| `b81d79f` | 23 Sep 2026 | Audit log responsive rework + `useMediaQuery` |
| `0ada573` | 23 Sep 2026 | Marketing landing page, `localStorage` session, `landing` stage |
| `b4c7fc4` | 16 Nov 2026 | Immediate-entry mode in the builder |
| `d4dd7db` | 16 Nov 2026 | "Converges with" comparator for moving averages |
| `12b26af` | 16 Nov 2026 | Remember the last value per metric |
| `f7044d7` | 16 Nov 2026 | Operand-based condition model + indicator registry |
| `0702070` | 16 Nov 2026 | Sample strategies migrated to the operand shape |
| `230f034` | 16 Nov 2026 | Plain-language sentences generated from the model |
| `55f6db7` | 16 Nov 2026 | Condition card rebuilt around left operand / comparator / right operand |
| `01973e7` | 16 Nov 2026 | Backtest seeded from the condition shape; landing copy |
| `ff1a3d2` | 16 Nov 2026 | Vitest unit tests for the condition model and editor helpers |
| `25a643c` | 7 Dec 2026 | Hash routing, log out, back links, Live Monitor strategy dropdown |
| `f477f14` | 7 Dec 2026 | PROJECT.md rewrite; routing documented in the README |
| `3884221` | 7 Dec 2026 | Immediate-entry mode removed from the builder; builder.md |
| `8bd43bd` | 7 Dec 2026 | Paper run phase 1: strategy model, repository, whole-spec validation |
| `0a89454` | 7 Dec 2026 | Paper run phase 2: indicator library and condition evaluator |
| `f93b5ad` | 7 Dec 2026 | Paper run phase 3: paper-run engine, calendar, feed, sizing, costs |
| `2f3f071` | 7 Dec 2026 | Paper run phase 4: strategies, lifecycle and paper runner wired into the app |
| (phase 5) | 7 Dec 2026 | Paper run phase 5: cleanup and docs |

---

## 6. Not built yet / limitations

- ❌ No backend / API server / database. Strategies live in this browser's `localStorage`
- ❌ No real authentication (login accepts any valid-looking email + non-empty password;
  session is plain `localStorage`; password change / reset are UI-only)
- ❌ No real broker integration (Kite Connect / Upstox / Fyers OAuth is mocked); live
  strategies trade through the paper engine with simulated fills
- ❌ No real market data: the `FixtureFeed` generates deterministic synthetic prices (behind
  the `MarketFeed` interface, ready for a broker feed)
- ❌ The holiday calendar is a stub; cost rates are labelled assumptions
- ❌ No UI to delete or duplicate strategies (model helpers exist); paper capital isn't editable
- ⚠️ Validation issues, paper progress and the report are plain text until the UI pass
- ⚠️ The landing page still describes and illustrates a "backtest" step (landing was out of
  scope for the paper-run change)
- ❌ Notification delivery (email) is UI-only; notifications are fixtures
- ❌ No end-to-end tests in the repo (flows were verified with a throwaway Playwright script)
- ⚠️ Styling is mostly inline (faithful to the mockup); Tailwind is installed but largely unused
- ⚠️ `src/assets/react.svg`, `vite.svg` and `hero.png` are leftover Vite template assets
- ⚠️ The selected Live Monitor strategy isn't in the URL

## 7. Suggested next steps
1. UI pass for the paper-run workflow (validation, progress, report), and landing copy
2. Backend (Node/Express or FastAPI) + DB (PostgreSQL) for users, strategies and the audit log
3. Real auth (JWT/OAuth) + broker OAuth (Zerodha Kite Connect first)
4. A Kite `MarketFeed` implementation and real order placement for live mode
5. Official NSE holiday calendar; broker-specific cost tables
6. Playwright e2e tests for the main flows + CI

---

## 8. Changelog: paper run replaces the simulated backtest (7 Dec 2026)

- The seeded backtest (`backtest.ts`, `Backtest` types, range switch, stale flag) is gone
- **Strategy model** (`StrategySpec` / `Strategy`) with a whole-spec hash, stored in
  `localStorage` through `StrategyRepo`; "New strategy" really creates a draft and samples /
  drafts open with their own spec
- **Whole-strategy validation**: unlisted symbols, quantity, exits, risk vs capital, time
  window and condition count are now errors; behaviour warnings explain AND-ed crosses,
  daily-only checks and mixed timeframes
- **Engine** (`src/engine/`): 12 indicators, condition evaluator, IST market calendar with
  square-off rules, deterministic fixture feed, explainable sizing, labelled costs and slippage,
  shared pre-trade checks, `stepPaperRun` and `buildReport`
- **Lifecycle**: draft → paper run (≥ 3 trading days) → paper complete → live ↔ paused;
  activation requires a complete paper run of the exact spec; each live strategy gets its own
  Algo-ID
- Live Monitor and Audit Log read engine events instead of scripted fixtures; audit rows carry
  `mode: 'paper' | 'live'`
- Exit rules no longer disappear when their panel is hidden; one AND/OR join per strategy
- Dev-only `?paperSpeed=N` to watch a full paper run in minutes

## 9. Changelog: navigation & UI fixes (7 Dec 2026)

**Navigation**
- Browser back / forward now work on every page (hash routing via `src/state/route.ts`)
- Refresh keeps you on the same page; deep links like `#/audit` work
- Back never returns you to a completed login / sign-up / broker form
- Route guard: no app access when signed out or before a broker is connected
- Page titles change per screen; pages scroll to the top on navigation
- In-app back links: Auth ("Back to home"), Broker select ("Back to settings"), Broker login
  ("Choose a different broker"), Builder & Monitor ("All strategies"), Settings ("Back to …")
- Wordmark is clickable (app → Strategies, auth → Landing, landing → top)

**Log out & account**
- Log out in the new account menu, in Settings, on the landing header (when signed in) and on
  the broker step for new accounts; it clears the session and resets state
- Landing page knows you're signed in ("Open dashboard" instead of "Get started")
- Restored sessions show the real user's name/email (was always "Ananya Rao")
- Edit profile and Change password buttons now work (were no-ops); Forgot password responds

**Forms**
- Sign up, Log in, broker login, profile and password are real forms (Enter submits)
- Visible validation errors instead of silently doing nothing
- Broker login validates fields; TOTP accepts pasted codes with spaces

**Bugs**
- A live (activated) strategy could still be edited through side, size, exit toggles, risk
  presets, days, AND/OR and time window; now every control is locked and visibly disabled
- Removing the middle condition dropped the wrong AND/OR join
- Symbol suggestions never closed on click-away
- Monitor "Edit strategy" for sample strategies opened a different strategy; now "View audit log"
- Notification and account panels close on outside click and Escape
- Reconnecting a broker through the flow cleared the "connection lost" banner
- Dead footer links (`#terms`, `#privacy`, `#contact`) replaced with working section links

**Live Monitor**
- The horizontal strategy tab strip is replaced by a dropdown picker

**Strategy Builder**
- Removed the "Enter immediately on activation" entry mode; every strategy enters on its
  conditions (the entry-mode switch and the backtest's "position opened at" line are gone)

**Layout & accessibility**
- Builder, Monitor, Action and Exit-rule layouts adapt to narrow screens (no horizontal overflow
  at 820 px); nav scrolls horizontally
- Strategy cards are keyboard-focusable (Enter / Space); toggles expose `role="switch"`;
  icon buttons have labels; segmented buttons expose `aria-pressed`
- `index.html` title fixed ("NoCodeTrader") with a meta description
