# NoCodeTrader: Project Overview

> A no-code, plain-English strategy builder for **retail algorithmic trading in India**.
> Users build a trading rule from dropdowns, read it back as one sentence, backtest it,
> pass pre-trade compliance checks, activate it, and then monitor and audit every
> decision the engine makes.

**Status:** Front-end prototype, complete as a clickable product. **UI only**: market data,
backtests, broker connections, sessions and the trading engine are all **simulated** from
fixtures. There is no backend, database, real broker API or real authentication yet. The
entry-condition model is already **engine-ready JSON**, designed to be sent unchanged to a
future evaluation backend.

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
| Persistence | `localStorage` (demo session only, key `nct.session`) | — |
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
`vitest` 80/80 tests pass (3 files) · `vite build` succeeds (JS 408 kB / 114 kB gzip, CSS 8 kB).

---

## 2. Architecture

```
src/
├── main.tsx                 Entry: reads URL flags → <App {...props}/>
├── App.tsx                  Picks which screen/flow to render from app state
├── index.css                Fonts, Tailwind import, base styles, keyframes (fadein, blip)
├── state/
│   ├── useApp.ts            ★ ALL app state + derived view-model (single hook, ~1.1k lines)
│   ├── types.ts             AppState, AppProps, CondDraft, Backtest, Stage, Screen, BrokerStep…
│   ├── conditions.ts        ★ Operand-based condition model: types, indicator/comparator
│   │                        registries, defaults, validation, sentence generator, canonical hash
│   ├── condEdit.ts          Editor helpers: draft ↔ condition, numeric field text, pickers
│   ├── route.ts             State ↔ hash URL, route guard, page titles
│   ├── backtest.ts          Seeded deterministic backtest simulator
│   ├── propsFromUrl.ts      Query-string → AppProps (variants / debug flags)
│   ├── conditions.test.ts   Unit tests: model, validation, sentences, hashing
│   ├── condEdit.test.ts     Unit tests: editor helpers
│   └── route.test.ts        Unit tests: URL mapping and guard
├── data/mock.ts             Fixtures: stocks, sample strategies (in the condition shape),
│                            audit rows, notifications, decision-feed script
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
    ├── Builder.tsx          Strategy Builder + backtest + compliance rail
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

**Simulated clock:** a 1.4 s interval (`TICK_MS`) advances `tick`. That drives the live
decision feed (one new entry every ~3 ticks for the strategy being watched, unless paused),
the oscillating P&L and the "last check" timestamps. Timestamps come from `mountedAt + tick`,
so render never reads the wall clock.

**Determinism:** every chart (backtest curve, intraday price, sparklines, landing equity curves)
uses a seeded Lehmer PRNG, so the same inputs always render the same picture.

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
- Summary bar: combined P&L today, trades this week, win rate
- Strategy cards grouped as **Deployed** (Active / Paused) and **Drafts**, each with the
  plain-English rule sentence, P&L, sparkline, and **inline rename** (clearing restores
  the default)
- Click (or **Enter / Space** when focused): Draft → Builder, Active/Paused → Live Monitor on
  that strategy
- "New strategy" entry and an empty-state variant
- 4 sample strategies: RELIANCE MA Cross, TCS Oversold Bounce, WIPRO Volume Spike (paused),
  ICICI Band Reversion (draft)

### 3.6 Strategy Builder (`Builder.tsx`), the core feature
- "All strategies" back link
- **Strategy name** (optional; defaults to `<SYMBOL> strategy`; naming doesn't invalidate the backtest)
- **Step 1: When this happens (entry)**
  - Up to **3 conditions** joined with **AND / OR**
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
- **Step 2: Action**: BUY / SELL, symbol auto-filled from condition 1, position size =
  **Auto-size** (volatility-adjusted) or **Fixed quantity**
- **Step 3: Exit rules (optional)**: take-profit % and stop-loss %, each toggleable
- **Risk ceiling**: max ₹ per trade, presets ₹1k / 2.5k / 5k / 10k / 25k, % of capital note
- **Plain-language preview** sentence generated from the condition model, updated live
- **Backtest**: ranges 1M / 3M / 6M / 1Y; equity curve with worst trade marked; stats (trades,
  win rate, net P&L, avg/trade, max drawdown); recent simulated trades. Seeded from a
  canonical hash of the conditions, so the same rule always gives the same result
- **Any edit marks the backtest stale**; activation requires a fresh backtest
- **Compliance rail** (read-only): broker account, static IP, 2FA, Algo-ID (issued on activation)
- **Lifecycle**: Draft → Activate (Algo-ID `NCT-4471-XG`) → **every control locked and visibly
  disabled while live** → Edit Strategy / Open Live Monitor
- Responsive: compliance rail stacks under the form below 1000 px; condition fields wrap

### 3.7 Live Monitor (`Monitor.tsx`)
- "All strategies" back link
- **Strategy dropdown** ("Monitoring ▾"): one entry per strategy (builder's strategy first,
  then samples; drafts excluded) with symbol and Running / Paused / Draft status; closes on
  pick, outside click or Escape
- Strategy bar: name, sentence, Algo-ID, last-check time, **pause / resume per strategy**.
  "Edit strategy" for the builder's strategy; "View audit log" for sample strategies
- **Decision feed**: narrated per-strategy event stream (Scan → Signal → Validation → Sizing →
  Compliance → Order → Duplicate rejected → exit checks)
- **Position card** (qty, avg price, LTP, live P&L; freezes when paused) and **intraday chart**
- Empty state with "Preview with sample data"; single-column layout below 900 px

### 3.8 Audit Log (`Audit.tsx`)
- 13 sample records (executed + rejected), each with a written **rationale**
- Rejection reasons: duplicate guard (30 s), risk-ceiling breach, outside time window,
  square-off window (15:00–15:30)
- **Filters**: date, decision, symbol, plus clear. Filters move above the table below 1100 px
- **List view** (expandable rows with decision / compliance / broker order / Algo-ID) and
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

### 3.11 Design system
- Warm off-white palette (`#f1efe9` bg), ink `#15150f`, **lime accent `#d8f533`**, semantic
  positive/negative P&L colours
- Uppercase micro-labels (`caps()`), large ghost numerals, pill-style sentence values
- Indian number formatting throughout (`₹12,34,567`)

### 3.12 Tests
- `conditions.test.ts` + `condEdit.test.ts`: condition model, validation, sentence
  generation, canonical hashing, editor helpers
- `route.test.ts`: every route ↔ hash round trip, unknown hashes, and the guard rules
- 80 tests, all passing

---

## 4. Domain / compliance concepts modelled
(Modelled on India's SEBI retail algo-trading framework.)
- **Algo-ID** tagging on every order
- **Static IP whitelisting**
- **Mandatory 2FA / TOTP**, with a fresh session each trading day and daily broker session expiry
- **Pre-trade checks** (4): broker account active, IP whitelisted, 2FA valid, Algo-ID attached
- **Risk controls**: per-trade ₹ ceiling (reject, never silently resize), volatility-adjusted
  sizing (14-day realised vol), duplicate-signal guard (30 s), run-time windows, intraday
  square-off block, daily loss limit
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

**Uncommitted (7 Dec 2026): navigation & UI fixes.** Hash routing with working browser
back/forward, route guard, log out everywhere, in-app back links, account menu, working
profile/password forms, form validation, builder lock fix, responsive layouts, accessibility
fixes. See section 8.

---

## 6. Not built yet / limitations

- ❌ No backend / API server / database. All data is in `src/data/mock.ts`
- ❌ No real authentication (login accepts any valid-looking email + non-empty password;
  session is plain `localStorage`; password change / reset are UI-only)
- ❌ No real broker integration (Kite Connect / Upstox / Fyers OAuth is mocked)
- ❌ No real market data or historical data. Backtests are seeded simulations, not evaluations
  of the rule (the condition JSON is ready for a real engine)
- ❌ No real execution engine, signal evaluation, order placement or risk engine
- ❌ User-built strategies aren't persisted. Only one builder strategy exists at a time, and it's
  lost on refresh
- ❌ "New strategy" doesn't create additional strategies; sample strategies aren't editable
  in the builder
- ❌ Notification delivery (email) is UI-only
- ❌ No end-to-end tests in the repo (flows were verified with a throwaway Playwright script)
- ⚠️ Styling is mostly inline (faithful to the mockup); Tailwind is installed but largely unused
- ⚠️ `src/assets/react.svg`, `vite.svg` and `hero.png` are leftover Vite template assets
- ⚠️ The selected Live Monitor strategy isn't in the URL (refresh returns to the builder's strategy)

## 7. Suggested next steps
1. Backend (Node/Express or FastAPI) + DB (PostgreSQL) for users, strategies and the audit log
2. Real auth (JWT/OAuth) + broker OAuth (Zerodha Kite Connect first)
3. Historical OHLC data and a real backtest engine that evaluates `StrategyCondition` JSON
4. Strategy CRUD (multiple strategies, saved drafts, editing samples)
5. Live engine: market-data websocket → signal evaluation → risk checks → order placement → audit
6. Playwright e2e tests for the navigation flows + CI

---

## 8. Changelog: navigation & UI fixes (7 Dec 2026)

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
