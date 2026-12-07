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
| Language | TypeScript, bundler mode. `@nct/core` and `apps/server` compile with `strict`; `apps/web` does not (it never has) | ~6.0 |
| Build tool / dev server | Vite + `@vitejs/plugin-react` | 8.3 / 6.1 |
| Styling | Inline style objects driven by design tokens (`src/lib/theme.ts`). Tailwind CSS v4 is wired into the build (`@tailwindcss/vite`, `@import` in `index.css`) but no component uses it | 4.3 |
| Unit tests | Vitest | 5.1 |
| Linting | oxlint (react, typescript, oxc plugins; `rules-of-hooks` = error) | 1.81 |
| Fonts | Google Fonts: **Outfit** (display), **Manrope** (body), **JetBrains Mono** (numbers/IDs) | — |
| Charts | Hand-built inline **SVG** polylines (no chart library) | — |
| Routing | Hash URLs mirrored from app state (`src/state/route.ts`); no router dependency | — |
| Persistence | `localStorage`: demo session (`nct.session`), per-user strategies (`nct.strategies:<email>`, versioned, shape-checked) the audit ledger (`nct.ledger:<email>`, SHA-256 chained via `crypto.subtle`) and when notifications were last read (`nct.notifs.read:<email>`) | — |
| Runtime deps | Only `react` + `react-dom` | — |

**Scripts**

```bash
npm install
npm run dev      # Vite dev server (apps/web)
npm run build    # tsc -b (all packages) && vite build (apps/web)
npm run lint     # oxlint
npm test         # vitest run (projects: packages/core, apps/web)
npm run preview  # serve the production build
npm run smoke    # engine smoke test in Node (apps/server)
```

**Workspace layout:** `packages/core` (`@nct/core`: the pure engine, condition/strategy
model, validation, lifecycle and pure ledger; a TypeScript source package with no build
step), `apps/web` (this React app, importing `@nct/core`) and `apps/server` (a skeleton
that runs the engine in Node). In the tree below, `engine/`, `data/`, `lib/format.ts` and
the pure `state/` modules (conditions, condEdit, symbols, strategy, strategyValidate,
strategyShape, lifecycle, features, ledger) live under `packages/core/src/`; everything
else lives under `apps/web/src/`.

**Build health (verified 7 Dec 2026):** `tsc -b` passes · `oxlint` 0 warnings ·
`vitest` 225/225 tests pass (14 files: 117 in core, 108 in web) · `vite build` succeeds
(JS 430 kB / 126 kB gzip, CSS 9 kB) · `npm run smoke` completes a 3-day run in Node.

---

## 2. Architecture

```
src/
├── main.tsx                 Entry: reads URL flags → <App {...props}/>
├── App.tsx                  Picks which screen/flow to render from app state
├── index.css                Fonts, Tailwind import (unused by components), base styles, keyframes
├── state/
│   ├── useApp.ts            ★ ALL app state + derived view-model (single hook)
│   ├── types.ts             AppState, AppProps, CondDraft, Stage, Screen, BrokerStep…
│   ├── conditions.ts        ★ Operand-based condition model: types, indicator/comparator
│   │                        registries, defaults, validation, sentence generator, canonical hash
│   ├── condEdit.ts          Editor helpers: draft ↔ condition, numeric field text, pickers
│   ├── strategy.ts          ★ StrategySpec / Strategy, specHash, sentence, pure helpers
│   ├── strategyValidate.ts  validateSpec(): whole-strategy errors + warnings
│   ├── strategyStore.ts     Per-user keys, guarded versioned load/save, backups, delete/move
│   ├── strategyShape.ts     Shape checks for stored strategies and runs
│   ├── userData.ts          Loading a user: samples (genuine paper runs), reconciling Algo-IDs
│   ├── ledger.ts            ★ Audit ledger: decisions → entries, SHA-256 chain, verifyChain, CSV
│   ├── useLedger.ts         Appends ledger entries as strategies change (ordered, async hashing)
│   ├── notifications.ts     Notifications derived from ledger entries
│   ├── strategyForm.ts      Builder form ↔ StrategySpec
│   ├── lifecycle.ts         ★ transition(): draft → paper_running → paper_complete → live ↔ paused,
│   │                        or draft → live directly (go_live, real orders, behind REAL_TRADING)
│   ├── features.ts          REAL_TRADING switch: flip once the backend places orders
│   ├── usePaperRunner.ts    Steps running paper/live runs, offline gap policy; shared FixtureFeed
│   ├── paperClock.ts        Wall clock, or dev-only ?paperSpeed=N simulated clock
│   ├── route.ts             State ↔ hash URL, route guard, page titles
│   ├── propsFromUrl.ts      Query-string → AppProps (variants / debug flags)
│   └── *.test.ts            conditions, condEdit, route, strategy, lifecycle, userData,
│                            controls, ledger, truth, useApp
├── engine/                  ★ Pure, deterministic engine (no clock, randomness or storage)
│   ├── types.ts             Bar, PaperRun, PaperEvent, PaperPosition, PaperTrade
│   ├── indicators.ts        12 indicators as bar-aligned series with warm-up nulls; warmupBars()
│   ├── evaluate.ts          evaluateCondition / evaluateEntry with plain-English reasons
│   ├── market.ts            IST + timeframe constants, session, stub holidays, trading days
│   ├── feed.ts              MarketFeed interface + deterministic FixtureFeed
│   ├── sizing.ts            Explainable risk/ATR sizing
│   ├── costs.ts             Slippage + labelled cost assumptions
│   ├── compliance.ts        Pre-trade checks shared by paper and live
│   ├── paper.ts             createPaperRun, stepPaperRun, applyGap, closeOutPosition, buildReport
│   └── *.test.ts            indicators/evaluator, paper engine
├── data/
│   ├── instruments.ts       The instrument list (only source for symbol validation)
│   └── mock.ts              Sample strategies (as Strategy objects)
├── lib/
│   ├── theme.ts             Design tokens: colours (C), font families (F), shadows, caps()
│   ├── format.ts            numIN/rupees/inr/signedRupees/fmtValue, istDate/istClock, rng(), priceOf()
│   ├── session.ts           load/save/clearSession, hasBrokerAccess, nameFromEmail()
│   └── useMediaQuery.ts     Responsive hook (inline styles can't use @media)
├── components/
│   ├── Chrome.tsx           Top nav bar, account menu, notification panel, connection-lost banner
│   ├── ui.tsx               Primitives: Label, Eyebrow, Section, TextField, SelectField,
│   │                        Segmented, Toggle, Sentence, PrimaryBtn, LinkBtn, BackLink, Banner
│   └── Hoverable.tsx        HoverBtn / HoverDiv (hover styles + keyboard access for clickable cards)
└── screens/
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

- `stage`: `login` / `signup` → `broker` (`select` → `oauth` → `done`) → `app`
- `screen` (inside `app`): `strategies` · `builder` · `monitor` · `audit` · `settings`
- `route.ts` maps state to a hash URL, and each page gets its own browser-history entry:

  | URL | Page |
  | --- | --- |
  | `#/login`, `#/signup` | Auth forms (`#/` or no hash: log in when signed out, the app when signed in) |
  | `#/broker`, `#/broker/authorise`, `#/broker/connected` | Broker onboarding |
  | `#/strategies`, `#/builder/<id>`, `#/monitor/<id>`, `#/audit`, `#/settings` | App screens (the builder and monitor carry the strategy id; an unknown id goes to `#/strategies`) |

- **Back / forward / refresh / deep links work.** The URL is pushed on navigation. Leaving
  the login form, sign-up form or broker hand-off *replaces* that history entry, so Back
  never drops you onto a form you've already completed.
- **Route guard:** signed-out visitors are sent to log in; signed-in users skip the auth
  forms; a new account must connect a broker before the app opens; the later broker steps
  need a broker picked first.
- **First load priority:** URL hash → `?stage=` (dev builds only; the guard still applies) →
  saved session (app) → **log in**. There is no landing page.
- Page `<title>` follows the route (e.g. "Live Monitor · NoCodeTrader").
- Hash URLs (not paths) so the build runs on any static host without rewrite rules.

**Runner clock:** `usePaperRunner` ticks every second. It advances the clock (wall-clock time,
or with the dev-only `?paperSpeed=N` a clock N× faster that skips closed-market periods) and
steps every running paper run and live run through the engine. The Live Monitor feed,
position, P&L and charts are derived from those runs, so nothing is scripted. The engine emits
nothing outside market hours.

**Offline policy (no backfill):** runs advance only while the app is open. When a run's cursor
is more than two minutes behind and market time was missed, the runner logs one `gap` event
("The app was closed from X to Y…"), closes an open position at the first available price
(`gap_exit`), marks the interrupted session so it doesn't count as a trading day, and continues
from now. A session counts only if the app evaluated it from open to close.

**Determinism:** the engine is pure (time, market data and session are passed in) and the
fixture feed is seeded per symbol and day, so the same inputs always replay to identical
events.

---

## 3. Features completed

### 3.1 Entry point
- **No landing page** (removed 7 Dec 2026). A signed-out visitor opens straight onto **Log in**,
  with a link to **Create an account**; a saved session opens the app directly

### 3.2 Authentication (`Auth.tsx`), demo only
- **Sign up**: name, email, password, confirm password
  - Live **password strength meter** (3 bars; Weak / Fair / Strong; hints)
  - Validation with visible errors: valid email, password ≥ 6 chars, passwords match
  - Name is optional; if left blank it's derived from the email ("test.user@…" → "Test User")
  - On submit: saves the session, then goes to broker connection (step 2 of 2)
- **Log in**: email + password (any password works in the demo), then straight into the app
- Real `<form>`s: **Enter submits**; correct `type` / `autocomplete` attributes
- "Forgot password?" explains that reset needs the (not yet built) account server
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
- **Position card**: Long / Short / Flat from the position, **Net P&L (run)** with realised and
  unrealised shown separately, qty, entry and last price; an **intraday chart** labelled with
  its real date, with the entry marked
- Market state: "Market open" or "Market closed · opens <date, time> IST"; the run note
  "Paper runs advance only while the app is open."
- Empty state; single-column layout below 900 px

### 3.8 Audit Log (`Audit.tsx`)
- Rows come from the **audit ledger** (`nct.ledger:<email>`), not from strategy objects:
  signals, rejections (repeats coalesced), simulated fills, exits (incl. manual and gap
  exits), gaps, paper start/stop/complete, activation, pause, resume, edit. No scans.
  Stopping, editing or deleting a strategy never touches it
- Header: "Tamper-evident ledger stored in this browser…" and **Ledger integrity: verified /
  broken at #n** (or "unchained" without `crypto.subtle`)
- Columns: timestamp (with year), **Mode**, symbol, event, decision (Executed / Rejected /
  Logged), real qty, checks ("n/a" on exits), **Order ref (simulated)**
- **Filters**: date, decision, **mode**, symbol, plus clear
- **List view** and **Grid view**; **Export CSV** with seq, mode, prev_hash and hash

### 3.9 Account & Settings (`Settings.tsx`)
- "Back to <previous screen>" link
- **Profile**: name / email, **Edit profile** (inline form, validated, saved to the session),
  **Log out**
- **Broker connection**: broker name and link time from the session (IP and 2FA "not checked:
  no broker API yet"), connect another broker, **disconnect with confirmation** (saved in the
  session, survives a refresh, pauses every live strategy)
- **Security**: **Change password** (demo only, nothing is stored); 2FA "Not available yet"
- **Notification preferences**: filter the in-app notifications (executed / rejected / paused)
- **Danger zone**: **Deactivate all** (a real pause of every live strategy, closing open
  positions first); **Delete account** (type `DELETE`; removes the session, strategies and
  ledger stored in this browser)

### 3.10 Variants / debug flags (`propsFromUrl.ts`)
| Param | Effect |
| --- | --- |
| `?stage=signup\|login\|broker\|app` | Dev only: open on that flow when the URL has no `#/…` route (the guard still applies) |
| `?empty=1` | Zero-data Strategies / Monitor / Audit |
| `?offline=1` | Start with the broker session down |
| `?ghost=0` | Hide ghost numerals |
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
- `userData.test.ts`: per-user store, load validation, samples, Algo-ID reconciling, `?stage=`
- `controls.test.ts`: manual exits on pause/edit/deactivate-all, offline gap policy
- `ledger.test.ts`: coalescing, hash chain, tamper detection, survival across lifecycle and
  restart, backups, CSV columns, the run event cap
- `truth.test.ts`: ledger notifications, status labels, short-sell wording
- `useApp.test.ts`: initial state, routes with ids, session writes, shared formatters
- 215 tests in 12 files, all passing

---

## 4. Domain / compliance concepts modelled
(Modelled on India's SEBI retail algo-trading framework.)
- **Algo-ID** tagging on every order
- **Static IP whitelisting**
- **Mandatory 2FA / TOTP** (planned; broker logins are simulated, so nothing is checked yet)
- **Pre-trade checks** (4): broker account active, IP whitelisted, 2FA valid, Algo-ID attached
  (marked "simulated" in paper runs)
- **Risk controls**: per-trade ₹ ceiling on the planned loss incl. slippage and costs (reject,
  never silently resize; a gap past the stop is flagged), ATR-adjusted sizing, one open position
  per strategy, run-time windows, intraday square-off block (15:00) and forced square-off (15:15);
  SELL entries are intraday short-sells
- **Paper trading before live**: at least 3 full trading days on paper, bound to the exact spec;
  or, by the user's choice, **go live directly** with real orders (skips the paper run; never
  both at once; disabled until the backend exists)
- **Append-only, hash-chained audit ledger** with reasoning for every decision, stored in this
  browser (permanent server-side retention arrives with the backend)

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
| `fdcc134` | 7 Dec 2026 | Paper run phase 5: cleanup and docs |
| `d0c7e48` | 7 Dec 2026 | Landing page removed; signed-out visitors land on log in |
| `bc70b3b` | 7 Dec 2026 | Fixes 1: per-user store, load validation, verified samples, 64-bit spec hash |
| `2f305b0` | 7 Dec 2026 | Fixes 2: engine correctness (planned-loss sizing, bar exits, latched crosses) |
| `881f9b3` | 7 Dec 2026 | Fixes 3: lifecycle controls, offline gap policy, strategy ids in the URL |
| `0ca81ab` | 7 Dec 2026 | Fixes 4: append-only SHA-256 chained audit ledger |
| `448340e` | 7 Dec 2026 | Fixes 5: truthful monitor, ledger notifications, no hard-coded broker values |
| `3004fab` | 7 Dec 2026 | Fixes 6: dead code removed, shared formatters/constants, tests, docs |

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
- ❌ No email delivery; notifications are in-app only (generated from the ledger)
- ❌ No end-to-end tests in the repo (flows were verified with a throwaway Playwright script)
- ⚠️ Styling is inline (faithful to the mockup); Tailwind is wired in but unused
- ⚠️ The audit ledger lives in one browser: truncating its newest entries can't be detected
  without a server copy
- ⚠️ Runs only advance while the app is open (gaps are logged, never backfilled)

## 7. Suggested next steps
1. UI pass for the paper-run workflow (validation, progress, report)
2. Backend (Node/Express or FastAPI) + DB (PostgreSQL) for users, strategies and the audit log
3. Real auth (JWT/OAuth) + broker OAuth (Zerodha Kite Connect first)
4. A Kite `MarketFeed` implementation and real order placement for live mode
5. Official NSE holiday calendar; broker-specific cost tables
6. Playwright e2e tests for the main flows + CI

---

## 8. Changelog: audit fixes, phases 1–6 (7 Dec 2026)

Fixes for the findings in the read-only audit (`errors.md`, kept out of the repo):
1. **Data**: strategies are stored per user (`nct.strategies:<email>`), shape-checked on load,
   unreadable or newer data backed up instead of dropped; samples carry genuine paper runs;
   64-bit spec hash; `?stage=` is dev-only and guarded.
2. **Engine**: the risk ceiling bounds the planned loss (both legs' slippage plus costs);
   exits use the closed bar's high/low (gaps fill at the open, stop wins ties); crosses count
   once; completed bars only; whole-rupee and window validation.
3. **Lifecycle**: pause / deactivate-all / edit close an open position as `manual_exit`;
   deactivate-all and disconnect are persisted; offline gap policy (no backfill); strategy ids
   in the URL.
4. **Audit ledger**: append-only, SHA-256 chained, per user, decisions only, integrity shown,
   CSV with seq/mode/hash; run events capped at 2000; storage errors surfaced.
5. **Truth in the UI**: Net P&L (run) with realised/unrealised, Long/Short/Flat, market-closed
   state, ledger-driven notifications, no hard-coded broker values, outdated paper run label,
   short-sell wording, copy sweep.
6. **Cleanup**: template assets, `StatTile` and the unused `startStage` default deleted; IST and
   timeframe constants live in `engine/market.ts`, ₹/number/date formatting in `lib/format.ts`;
   the two `Sizing` types are now `SizingMode` (form) and `SizingRule` (spec).

## 9. Changelog: landing page removed (7 Dec 2026)

- The marketing landing page (`Landing.tsx`) and the `landing` stage are gone
- Signed-out visitors (first visit, `#/`, or any app URL) land on **Log in**, which links to
  **Create an account**; log out also returns to Log in; deleting the account opens sign up
- Auth no longer has a "Back to home" link; `?stage=landing` is no longer accepted

## 10. Changelog: paper run replaces the simulated backtest (7 Dec 2026)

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

## 11. Changelog: navigation & UI fixes (7 Dec 2026)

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
