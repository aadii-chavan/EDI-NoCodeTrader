# NoCodeTrader

Plain-English strategy builder for retail algo trading, implemented from the
`NoCodeTrader.dc.html` design project.

**React 19 + Vite + TypeScript.** Front end only. Strategies are
validated by a **paper run**: the real rule logic (`src/engine/`) runs on
live-style market data with simulated fills, and a strategy is activated after
a completed paper run of that exact strategy. Alternatively a draft can **go live
directly with real orders, skipping the paper run** (never both at once): the
rule, checks and button exist, but the button stays disabled until the backend
places orders (`REAL_TRADING` in `src/state/features.ts`). Market data comes
from a deterministic fixture feed and broker connections are simulated. Every
decision (signals, simulated fills, exits, rejections, pauses) is written to a
tamper-evident, SHA-256 hash-chained audit ledger stored in this browser.
Paper runs advance only while the app is open: when it reopens after a gap, the
run logs the gap, closes any open position at the first price and continues
from now (no backfill).

## Run

```bash
npm install
npm run dev      # web dev server (apps/web)
npm run build    # typecheck every package + production build of the web app
npm run lint     # oxlint over the whole repo
npm test         # Vitest: every package's tests (core + web)
npm run smoke    # runs the engine in Node (apps/server, via tsx)
```

The repo is an npm workspace:

| Package | Path | What it is |
| --- | --- | --- |
| `@nct/core` | `packages/core` | Pure TypeScript trading core: no React, DOM, storage, clock or randomness. A source package (its `exports` point at `src/index.ts`), so there is no build step |
| `@nct/web` | `apps/web` | The React app; imports the core from `@nct/core` |
| `@nct/server` | `apps/server` | Skeleton that proves the core runs in Node (`npm run smoke -w apps/server`) |

## Demo mode

An offline demo of the whole product: the same server, order guards, live
runner, kill switch and audit ledger, against a **simulated broker** and
**seeded simulated market data** on a replay clock. With `DEMO_MODE=true` the
server builds no Dhan client, reads no `DHAN_*` variable and makes no broker
network call. LIVE and LIVE DATA can't be reached: the mode is always
`SIMULATED`. Every screen shows the **DEMO · SIMULATED · orders → SIMULATED
BROKER** badge at the bottom left. Click it, or press **D**, to open the replay
controls: market time, replay speed and the demo's kill switch (Esc closes
them). The real Dhan integration (`apps/server/src/dhan`) is still in the
repo, behind the switch.

The Strategies page offers nine sample strategies (ids `demo-…`). Each
card shows a backtest of that strategy over the last 10 sessions of the
simulated data: P&L, trades, win rate and max drawdown, from core's own paper
engine with ₹5,00,000 of paper capital and ₹2,000 risked per trade. It also
shows the stock's price, its change today and a sparkline of today's session
on the replay clock, refreshed every 3 s. These are computed figures on
seeded data; the card labels are plain and never claim live or real. Some samples win, some lose,
and one has no signal in the window.

```bash
npm run demo                     # same as demo:local
npm run demo:local               # API (127.0.0.1:8787) + web (http://127.0.0.1:5173/), DEMO_MODE=true
npm run demo:local -- --reset    # wipe demo state first, replay from the seed's first day
npm run demo:local:clean         # the same, with DEMO_CLEAN_UI=true (recording mode, see below)
npm run demo:showcase            # scripted scenarios against the running demo (or starts its own)
npm run demo:showcase -- --reset # the same, from a clean state: same seed, same outcomes
npm run demo:kill -- on|off|status   # the demo's kill switch (a file, like /etc/nct/KILL)
```

`demo:showcase` saves the sample strategies. Three of them are used in its
scenarios: RSI 14 < 30 AND price above VWAP; EMA 9 crossing above EMA 21;
price below the lower Bollinger Band with volume above its 20-bar average. It
then runs, through the product's own HTTP API:

1. A full run on the replay clock: armed, then entry, holding and an exit by target or stop.
2. Order guards blocking orders: a TCS order over the ₹2,000 cap, and a limit 15% from the price (10% band).
3. The simulated broker rejecting an order for insufficient funds, after every guard passed.
4. The kill switch: the run halts as needs_attention, new runs get 409, a manual SELL gets 422, then acknowledge and close by hand.

It finishes by printing the audit ledger. The ledger is SHA-256 hash-chained,
written by those real runs, and verified. In the web app, the Audit Log
re-verifies it in the browser.

Settings (in `.env.demo` at the repo root, or the environment; all optional):

| Variable | Default | What it does |
| --- | --- | --- |
| `DEMO_MODE` | `true` | Forced on by the demo scripts. Any value but empty/`false` turns it on for `apps/server` |
| `DEMO_SEED` | `nct-demo-1` | Seed of the market data and the broker's latency/fills. Same seed, same bars |
| `DEMO_DATE` | `2026-12-01` | First replayed trading day (must be a trading day) |
| `DEMO_SPEED` | `60` | Replay speed: 1, 30, 60, 120 … (also `--speed N`, or the badge's controls / D) |
| `DEMO_DIR` | `apps/server/.cache/demo` | Demo state: orders, runs, simulated account, ledger, clock, `KILL` |
| `DEMO_CLEAN_UI` | `false` | Recording mode for the web app (UI only); `true`, `1`, `yes` or `on` turns it on. Also `--clean` |
| `PORT` | `8787` | API port |

Flags: `--reset`, `--seed S`, `--date YYYY-MM-DD`, `--speed N`, `--no-web` (API only), `--clean`.

**Clean recording mode** (`npm run demo:local:clean`, or `DEMO_CLEAN_UI=true`).
The web app hides the floating mode badge at the bottom left as well. Press
**D** to open the replay-speed and kill-switch controls in a small panel at
the top right; press D again or Esc to close it.
Three small labels stay visible: the "Simulated broker · DEMO" pill in the
header, the SIMULATED tag on the live-run card, and the "Simulated broker
account (DEMO)" heading. The flag changes the UI only. The server enforces
DEMO_MODE exactly as before: no LIVE or LIVE DATA, and no broker network
call. When you record or present in clean mode, say out loud that this is
simulated mode, with simulated market data and a simulated broker, and no
real orders.
The replay clock runs 09:10–15:35 IST per trading day and skips nights,
weekends and holidays. The 15:00 entry cutoff and 15:10 square-off work on it.
The simulated broker takes LIMIT orders only. Statuses go PENDING → OPEN →
TRADED (fills can be partial), CANCELLED (the runner cancels after 60 s) or
REJECTED (10% band, insufficient funds, market closed). The demo account
starts with ₹50,000 and a few past orders, all marked `DEMO-SEED`. They are
generated, not real trades.

Limits: SBIN and ITC have simulated data, but core's instrument list does not
include them, so strategies and the order guards refuse them. The stocks
you can trade in the demo are WIPRO, TCS, INFY, RELIANCE, HDFC BANK and ICICI BANK. `npm
run demo:droplet` is the old, legacy SSH and droplet script. It is not part
of the demo.

## Entry point

There is no landing page. A signed-out visitor lands straight on **Log in**
(`#/login`), with a link to **Create an account** (`#/signup`); signing in or
registering drops them into the app on the Strategies overview, and a saved
session means a refresh opens the app directly.

Screens are selected by the `stage` / `screen` state machine in
`src/state/useApp.ts`. `src/state/route.ts` mirrors that state into a hash URL
(`#/strategies`, `#/builder/<id>`, `#/monitor/<id>`, `#/audit`, `#/settings`,
`#/login`, `#/signup`, `#/broker`, …), so the browser's back / forward buttons, refresh and
deep links all work, with no router dependency. Hash URLs need no server rewrite
rules, so the build runs on any static host. A guard keeps signed-out visitors
out of the app, sends new accounts through broker connection first, and sends
an unknown strategy id to `#/strategies`.

Session persistence is `localStorage` via `src/lib/session.ts`; it is demo-only
and is not authentication. Log out from the account menu (avatar, top right),
or from Settings; it returns to Log in.

## Screens

| Screen | Component |
| --- | --- |
| Strategies overview | `src/screens/Strategies.tsx` |
| Strategy Builder | `src/screens/Builder.tsx` |
| Live Monitor | `src/screens/Monitor.tsx` — strategy dropdown; feed, position and P&L from paper/live runs |
| Audit Log | `src/screens/Audit.tsx` — rows flow with the page; filters collapse above the table below 1100px |
| Account & Settings | `src/screens/Settings.tsx` |
| Sign up / Log in | `src/screens/Auth.tsx` |
| Broker onboarding | `src/screens/BrokerFlow.tsx` |

## Variants

The design exposed editor props for its alternate states. They are read from the
query string instead (see `src/state/propsFromUrl.ts`):

| Param | Effect |
| --- | --- |
| `?stage=signup` \| `login` \| `broker` \| `app` | **Dev only.** Open on that flow when the URL has no `#/…` route; the route guard still applies, so a signed-out visitor never reaches the app. |
| `?empty=1` | Zero-data variants of Strategies / Monitor / Audit |
| `?offline=1` | Start with the broker session down |
| `?ghost=0` | Hide the oversized ghost numerals |
| `?pills=0` | Render strategy sentences without inline value pills |
| `?paperSpeed=N` | **Dev only.** Run paper/live strategies on a clock N× faster that skips closed-market hours (e.g. `600` finishes a 3-day paper run in about two minutes) |

## Structure

Paths below are inside `apps/web/` unless they say `packages/core/`.

- `src/state/useApp.ts` — all app state and derived view-model. Screens are
  presentational.
- `packages/core/src/state/strategy.ts`, `strategyValidate.ts`, `strategyShape.ts`,
  `lifecycle.ts`, and in the web app `strategyStore.ts`, `userData.ts` — the strategy model,
  whole-spec validation, per-user persistence (`nct.strategies:<email>`, checked
  on load, unreadable data kept under a backup key) and the draft → paper run →
  paper complete → live ↔ paused lifecycle.
- `packages/core/src/state/ledger.ts` (pure: drafts, hashing, `verifyChain`, CSV),
  and in the web app `ledgerStore.ts`, `useLedger.ts`, `notifications.ts` — the audit ledger
  (`nct.ledger:<email>`: append-only, SHA-256 chained, `verifyChain`, CSV
  export) and the notifications derived from it (read state saved in
  `nct.notifs.read:<email>`).
- `src/state/usePaperRunner.ts` — steps running paper and live runs, and applies
  the offline gap policy.
- `packages/core/src/engine/` — pure, deterministic engine: indicators, condition evaluator,
  market calendar, fixture feed, sizing, costs, pre-trade checks and
  `stepPaperRun` / `buildReport`.
- `packages/core/src/data/instruments.ts` — the instrument list (the only source for symbol
  validation); `packages/core/src/data/mock.ts` — the sample strategies.
- `packages/core/src/lib/format.ts` — ₹ / number formatting used in engine text;
  `src/lib/uiFormat.ts` — display-only dates, clocks and signed amounts;
  `packages/core/src/engine/market.ts` holds the IST and timeframe constants.
- `src/lib/theme.ts` — design tokens (colors, type families).
- `src/components/ui.tsx` — shared primitives (fields, segmented controls,
  toggles, banner, sentence renderer).

Styling is inline style objects with design tokens, 1:1 with the design source.
Tailwind v4 is still wired into the build (`@import "tailwindcss"` in
`index.css`), but no component uses its classes.
