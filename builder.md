# The Strategy Builder

Everything about the Strategy Builder in NoCodeTrader: what the user sees, how each control
behaves, the data model underneath, validation, the plain-English sentence, the paper run
that replaced the simulated backtest, the draft → paper run → live lifecycle, and the current
limitations.

*Updated 7 Dec 2026 for the paper-run workflow.*

---

## 1. What it is

The Strategy Builder is the core screen of the app. A user describes one trading rule using
dropdowns and number boxes, without writing code:

> **When** *something happens on a stock* → **do** *buy or sell* → **exit** *at a profit or
> loss* → **never risk more than** *₹X per trade*.

The builder shows the rule back as a sentence, validates the whole strategy, and runs it as a
**paper run**: the real rule logic evaluated on live-style market data with simulated fills,
for at least **3 trading days**. Only a completed paper run of that **exact** strategy unlocks
**Activate**. Activating sends it to the Live Monitor and locks it against edits.

Strategies are saved in the browser (`localStorage`, key `nct.strategies`); there is no server
yet. Market data comes from a deterministic fixture feed behind a `MarketFeed` interface, so a
broker feed can replace it. The whole strategy is **engine-ready JSON** (`StrategySpec`, §5).

**URL:** `#/builder` · **Nav label:** "Strategy Builder" · **Page title:** "Strategy Builder · NoCodeTrader"

---

## 2. Where the code lives

| File | What it holds |
| --- | --- |
| `src/screens/Builder.tsx` | The whole builder UI (presentational only): header, condition cards, steps 2–3, risk ceiling, preview, validation issues, lifecycle actions, paper-run status/report, compliance rail |
| `src/state/useApp.ts` | Builder form state and the view-model: per-condition fields, options, errors and handlers; preview sentence; validation; lifecycle actions; paper progress and report |
| `src/state/strategy.ts` | **The strategy model**: `StrategySpec`, `Strategy`, `specHash`, `defaultSpec`, `strategySentence`, and pure helpers (`createStrategy`, `duplicateStrategy`, `renameStrategy`, `updateSpec`, `removeStrategy`) |
| `src/state/strategyValidate.ts` | `validateSpec()`: whole-strategy errors and warnings |
| `src/state/strategyStore.ts` | `StrategyRepo` interface; guarded, versioned `localStorage` and in-memory implementations |
| `src/state/strategyForm.ts` | Builder form ↔ `StrategySpec` (`formFromSpec`, `specFromForm`) |
| `src/state/lifecycle.ts` | `transition()`, `canStartPaper`, `canActivate`, `isLocked` |
| `src/state/usePaperRunner.ts`, `paperClock.ts` | Advances running paper/live runs; dev-only `?paperSpeed=N` |
| `src/state/conditions.ts` | **The condition model**: types, indicator and comparator registries, defaults, compatibility rules, validation, canonical JSON + hash, sentence generator |
| `src/state/condEdit.ts` | Pure editing helpers on a condition *draft*: numeric text handling, picking indicators, comparators, right operand, lines, timeframe, symbols; remembered values |
| `src/engine/*` | The paper-run engine (pure): indicators, evaluator, sizing, costs, compliance checks, market calendar, fixture feed, `stepPaperRun`, `buildReport` (§10) |
| `src/data/instruments.ts` | The instrument list: the only source for symbol lookup and validation |
| `src/data/mock.ts` | Sample strategies (as `Strategy` objects) and demo notifications |
| `src/components/ui.tsx` | Shared controls: `TextField`, `SelectField`, `Segmented`, `Toggle`, `Sentence`, `PrimaryBtn`, `LinkBtn`, `StatTile`, `BackLink` |

**Pattern:** `Builder.tsx` contains no logic. It renders what `useApp` hands it (`app.conds`,
`app.previewParts`, `app.canActivate`, …) and calls the handlers it's given.

---

## 3. Screen layout (top to bottom)

Two columns on wide screens: the form on the left, a 320 px **compliance rail** on the right
(sticky). Below **1000 px** wide the rail moves underneath the form.

1. **"← All strategies"** back link
2. **Header**: big "Strategy / Builder" title, a status chip and a state note per status:
   - Draft: *"Draft. Run it on paper for 3 trading days before it can go live."*
   - Paper run: *"Paper run in progress. Fields are locked until it finishes or you stop it."*
   - Paper complete: *"Paper run complete. Review the report, then activate."*
   - Live: *"Live. Fields are locked while the strategy is running."*
   - Paused: *"Paused. Resume it from the Live Monitor."*
3. **Strategy name** field (optional)
4. **Changed-since-paper-run banner** (amber) when a draft's spec no longer matches its kept
   paper run: *"Strategy changed since its paper run. Run it on paper again before activating,
   or restore the tested version."*
5. **Step 01 · When this happens** (entry conditions + time window)
6. **Step 02 · Do this** (action)
7. **Step 03 · optional · Exit rules**
8. **Maximum risk per trade** (dark panel)
9. **Plain-language preview · updates live**
10. **Validation issues** (plain text): errors in red, warnings as notes
11. **Actions**: Start paper run / Stop paper run / Activate Strategy / Edit Strategy / Open Live Monitor →
12. **Paper-run status and report** (plain text, once a paper run exists)
13. **Compliance rail** (right column)

The validation, actions and paper-run blocks are deliberately plain text for now; a later UI
pass will design them.

---

## 4. Every control, in detail

### 4.1 Strategy name
- Free text, optional. Stored on the strategy (`Strategy.name`), not in the spec.
- Placeholder and fallback: **`<action symbol> strategy`** (e.g. "RELIANCE strategy"), or
  "Untitled strategy" if the action symbol is empty.
- Helper text: blank → *"Leave blank and it will be called "RELIANCE strategy"."*;
  filled → *"Used on the Live Monitor tab and anywhere this strategy is listed."*
- **Renaming is allowed in any status** (it's metadata) and doesn't change `specHash`, so it
  never blocks activation.

### 4.2 Step 01: When this happens

Every strategy enters on its conditions. (An "Enter immediately on activation" mode existed
until 7 Dec 2026 and was removed.) A counter **`n/3`** at the top right shows how many
conditions exist.

#### Condition cards (up to 3)
Each card is labelled **CONDITION 1/2/3**. Cards 2 and 3 have a **Remove** button. Between
cards there's an **AND / OR** switch (default **AND**). **"+ Add another condition"** appears
while there are fewer than 3.

A normal ("rule") card has:

| Field | What it does |
| --- | --- |
| **Stock symbol** | Text box with autocomplete (see below) |
| **Indicator** | The *left operand*: one of 12 indicators (§5.2). Condition 1 also offers **"Compare two stocks"** |
| Indicator params | Small boxes under the indicator (e.g. Period 20; MACD Fast/Slow/Signal), prefilled with defaults |
| **Line** | For multi-line indicators only (MACD, Bollinger Bands, Stochastic) |
| **Comparator** | crosses above/below, is above/below, rises/falls by %, converges with (§5.3). Under it, a hint: *"Event: fires once, on the candle it happens"* or *"State: true for as long as it holds"* |
| **Over … bars** | Look-back, shown only for rises/falls by % |
| **Within … % of price** | Tolerance, shown only for converges with |
| **Compared with** | The *right operand*: **Fixed value**, or any indicator on the same scale as the left one. Percent comparators only allow Fixed value |
| Value box | Shown for Fixed value. Label and unit depend on the left indicator (see below) |
| Right params / Line / **Multiplier ×** | Same as the left side, for an indicator on the right. Multiplier appears for volume-type right operands |
| **Timeframe** | 1 min, 5 min, 15 min, 1 hour, Daily (default) |

**Value box labels** for a Fixed value:

| Left indicator's scale | Label | Prefix / hint | Example |
| --- | --- | --- | --- |
| price (Price) | Price level | ₹ | ₹2,850 |
| price (other, e.g. ATR, SMA) | Level | ₹ | ₹57 |
| percent (RSI, Stochastic) | "RSI level" / "Stochastic level" | hint 0–100 | 30 |
| volume | Volume | hint "shares" | 1,00,000 |
| ratio (MACD) | Value | — | 0 |
| any, with rises/falls by % | Percent move | hint % | 2 |

Price and volume values are shown with Indian digit grouping (`1,00,000`).

**"Compare two stocks"** card (condition 1 only):
- **Stock A** *vs* **Stock B** symbol boxes (both with autocomplete)
- **Relative move over**: *rises by %* (reads "outperforms") or *falls by %* (reads "underperforms")
- **Percent move** (%), **Timeframe**
- Switching into it defaults Stock B to **TCS**, 2%, rises.

**Stock-symbol autocomplete**
- Focusing or typing in a symbol box opens **"Matching instruments · NSE"**.
- Matches if the ticker *starts with* the text or the company name *contains* it
  (case-insensitive). Each row shows ticker, company name and last price (LTP).
- Clicking a row fills the box. Clicking away closes the list (150 ms delay so a click on a
  row still lands). No match shows *"No instrument matches that search."*
- Available stocks (from `mock.ts`): RELIANCE ₹2,850 · TCS ₹4,120 · INFY ₹1,585 ·
  HDFC BANK ₹1,690 · ICICI BANK ₹1,245 · WIPRO ₹498.
- Any non-empty text is accepted. A symbol that isn't in the list gets a reference price of ₹1,000.
- Changing **condition 1's** symbol also overwrites the **action symbol** in Step 02.

**Adding a condition** creates *RSI(14) is below 32 on the daily chart* for condition 1's
stock, joined with AND.

#### Time window (under the conditions)
- Toggle **"Only run during specific times"** (off by default): *"Outside this window the
  strategy stays dormant."*
- When on: **Start** (default 09:20) and **End** (15:10) time pickers, and **Days** buttons
  Mon–Fri (all on by default).

### 4.3 Step 02: Do this
- **Order side**: BUY (default) / SELL.
- **Stock symbol · auto-filled from condition**: free text, follows condition 1's symbol
  until edited directly (and is overwritten again if condition 1's symbol changes). It must
  be a listed instrument (validation error otherwise).
- **Position size** (the exact rules are in §10.4):
  - **Auto-size** (default): as many shares as the risk ceiling allows at the stop-loss
    distance (or at full value with no stop), reduced when ATR is above its 20-bar average.
    Never increased; a trade that can't fit is rejected, not resized.
  - **Fixed quantity** shows a **Quantity (shares)** box (default 25). Must be a whole
    number ≥ 1; a signal is rejected if that quantity would breach the risk ceiling.

### 4.4 Step 03 · optional: Exit rules
- **"+ Add exit rule"** / **"– Hide exit rules"** shows or hides the panel (hidden by default).
- Two cards, each with an on/off toggle (both on by default):
  - **Take profit at** `4` %. Off: *"No profit target — the position runs until your exit
    condition or square-off."*
  - **Stop loss at** `2` %. Off: *"No stop order. Your per-trade maximum still applies at entry."*
- Exit rules follow their **own toggles**, whether or not the panel is shown. Hiding the panel
  is display only. Enabled values must be between 0.01 % and 100 %.

### 4.5 Maximum risk per trade
- Dark panel tagged **"Hard ceiling · cannot be bypassed"**.
- A big **₹ amount** input (default **₹5,000**). Non-digits are stripped; empty means 0.
- *"Every order is pre-checked against this number. If a computed position would exceed it,
  the signal is rejected and logged — not resized silently, not queued for later."*
- **Quick select**: ₹1,000 · ₹2,500 · ₹5,000 · ₹10,000 · ₹25,000.
- Note: *"At ₹5,000 per trade, a full stop-out costs roughly 1.0% of a ₹5,00,000 account."*
  The account is the spec's `paperCapital` (default ₹5,00,000, not editable in the UI yet).
- Must be more than ₹0 and no more than the paper capital.

### 4.6 Plain-language preview
The whole strategy as one sentence, updated on every keystroke. User-chosen values appear as
**pills** (turn off with `?pills=0`). Examples:

> When `RELIANCE` `price` crosses above `₹2,850` on the daily chart, `buy` `a volatility-adjusted
> quantity` of `RELIANCE`, risking no more than `₹5,000` on the trade.

> When `RELIANCE` `RSI(14)` is below `30` and `EMA(20)` crosses above its `EMA(50)` on the daily
> chart between `09:20–15:10` on Mon, Tue, Wed, Thu, Fri, `sell` `25 shares` of `RELIANCE`,
> risking no more than `₹10,000` on the trade. Exit at `+4% profit` or `−2% loss`.

Full rules in §7.

### 4.7 Actions
| Button | Shown when | Does |
| --- | --- | --- |
| **Start paper run** | Draft | Starts a paper run bound to this spec's hash (§9). Disabled while there are validation errors, with the first reason shown in red |
| **Stop paper run** | Paper run in progress | Stops and **discards** the run; back to draft |
| **Watch in Live Monitor →** | Paper run in progress | Opens the monitor on this strategy |
| **Activate Strategy** | Paper complete (or a draft whose kept paper run matches the spec again) and `canActivate` | Goes live and gets an Algo-ID (§9) |
| **Edit Strategy** | Paper complete or Live | Back to draft so fields unlock; the paper run is kept |
| **Open Live Monitor →** | Live | Opens `#/monitor` on this strategy |

A refused action leaves its reason under the buttons (`notice`).

### 4.8 Paper-run status and report
- While running: *"Paper run in progress: day 1 of 3 · 128 checks · 4 signals · 2 rejections ·
  1 trades · holding 12 × TCS"*.
- When complete, the report (from `buildReport`): verdict and message, trading days, checks,
  signals, rejections, trades, win rate, net P&L after costs, average per trade, max drawdown,
  worst trade, and a *small sample* note under 10 trades. Verdicts:
  - **ready**: net P&L ≥ 0 after costs
  - **net_loss**: lost money after costs (activation is still allowed; review first)
  - **no_signals**: no trades (conditions never matched, or every signal was rejected)
  - **too_few_days**: fewer than 3 full trading days

### 4.9 Compliance rail (right column)
- **"Compliance · read only"**, *"Managed by your broker. Not editable here."*
  - Broker account **ZR••••4471** · Static IP whitelist **49.36.•••.112 · verified** ·
    Two-factor authentication **Active · TOTP** · Algo-ID **"issued on activation (n/a in
    paper runs)"** (grey dot), or the strategy's own Algo-ID (green, e.g. `NCT-5821-KQ`) once live.
  - The broker dot turns grey when the broker connection is down (pre-trade checks then fail).
- A **"100%"** card: *"of signals — executed or rejected — are written to the permanent audit
  log before any order leaves this device."* with a **View audit log** link (`#/audit`).

---

## 5. The condition model (`conditions.ts`)

### 5.1 Types (all plain JSON)

```ts
type Operand =
  | { kind: 'indicator'; indicator: IndicatorId; params: Record<string, number>;
      line?: string; multiplier?: number }
  | { kind: 'value'; value: number }

type Condition = {            // a "rule": left  comparator  right
  kind: 'rule'; symbol: string; timeframe: Timeframe
  left: Operand; comparator: Comparator; right: Operand
  lookback?: number           // rises_by_pct / falls_by_pct only
  tolerancePct?: number       // converges_with only
}

type CompareCondition = {     // "Compare two stocks"
  kind: 'compare'; symbol: string; symbol2: string
  comparator: 'rises_by_pct' | 'falls_by_pct'; pct: number; timeframe: Timeframe
}

type StrategyCondition = Condition | CompareCondition
type Join = 'AND' | 'OR'      // one join for the whole strategy
type Timeframe = '1m' | '5m' | '15m' | '1h' | '1D'
```

The conditions sit inside the whole-strategy spec (`strategy.ts`):

```ts
type StrategySpec = {
  entryMode: 'condition' | 'immediate'   // 'immediate' is model-only; the builder doesn't offer it
  conditions: StrategyCondition[]        // max 3
  join: 'AND' | 'OR'
  window: null | { start: 'HH:MM'; end: 'HH:MM'; days: number[] }   // days: 0 = Sun … 6 = Sat
  action: { side: 'BUY' | 'SELL'; symbol: string; sizing: { mode: 'auto' } | { mode: 'fixed'; qty: number } }
  exits: { takeProfitPct: number | null; stopLossPct: number | null }  // null = off
  riskCeiling: number                    // ₹ per trade
  paperCapital: number                   // ₹, default 5,00,000
}

type Strategy = {
  id: string; name: string; spec: StrategySpec
  status: 'draft' | 'paper_running' | 'paper_complete' | 'live' | 'paused'
  paper: PaperRun | null     // latest paper run (kept after edits)
  live: PaperRun | null      // the run behind a live/paused strategy
  algoId: string | null; createdAt: number; updatedAt: number
}
```

`specHash(spec)` is a 31-bit FNV-1a of the canonical (key-sorted) JSON of the **entire** spec;
the name is not part of it.

No Dates, functions or NaN, so a strategy's conditions can be sent to a backend as-is.
`normalizeExtras()` makes sure the JSON only carries `lookback` / `tolerancePct` when the
comparator actually uses them.

Example (the WIPRO sample strategy):

```json
[
  { "kind": "rule", "symbol": "WIPRO", "timeframe": "1m",
    "left":  { "kind": "indicator", "indicator": "volume", "params": {} },
    "comparator": "crosses_above",
    "right": { "kind": "indicator", "indicator": "avg_volume", "params": { "period": 20 }, "multiplier": 2 } },
  { "kind": "rule", "symbol": "WIPRO", "timeframe": "1m",
    "left":  { "kind": "indicator", "indicator": "price", "params": {} },
    "comparator": "is_above",
    "right": { "kind": "indicator", "indicator": "vwap", "params": {} } }
]
```
with `join: "AND"`.

### 5.2 Indicator registry (`INDICATORS`)

Each indicator has a **value kind** (its unit). Only indicators of the same kind can be compared.

| Id | Picker label | Params (default, range) | Lines | Value kind | Timeframes |
| --- | --- | --- | --- | --- | --- |
| `price` | Price | — | — | price | all |
| `volume` | Volume | — | — | volume | all |
| `avg_volume` | Average volume | Period (20, 2–200) | — | volume | all |
| `sma` | SMA | Period (20, 2–500) | — | price | all |
| `ema` | EMA | Period (20, 2–500) | — | price | all |
| `rsi` | RSI | Period (14, 2–100) | — | percent | all |
| `macd` | MACD | Fast (12, 2–100), Slow (26, 3–200), Signal (9, 2–100) | MACD line, signal line, histogram | ratio | all |
| `bbands` | Bollinger Bands | Period (20, 2–200), Std dev (2, 0.5–5, decimals) | upper, middle, lower | price | all |
| `supertrend` | SuperTrend | Period (10, 2–100), Multiplier (3, 0.5–10, decimals) | — | price | all |
| `vwap` | VWAP | — | — | price | **intraday only** (1m–1h) |
| `atr` | ATR | Period (14, 2–100) | — | price | all |
| `stoch` | Stochastic | %K (14, 2–100), %D (3, 1–50), Smooth (3, 1–50) | %K, %D | percent | all |

All params are whole numbers except Bollinger *Std dev* and SuperTrend *Multiplier*.
VWAP explains itself on Daily: *"VWAP resets every session, so it only works on intraday
charts (1 min to 1 hour)."*

Adding an indicator is one entry in this table. The picker, param boxes, validation and
sentence all read from the registry.

### 5.3 Comparator registry (`COMPARATORS`)

| Id | Label | Type | Extra field | Right side must be |
| --- | --- | --- | --- | --- |
| `crosses_above` | crosses above | **event** (fires once, on the flip candle) | — | value or same-scale indicator |
| `crosses_below` | crosses below | event | — | value or same-scale indicator |
| `is_above` | is above | **state** (true while it holds) | — | value or same-scale indicator |
| `is_below` | is below | state | — | value or same-scale indicator |
| `rises_by_pct` | rises by % | state | `lookback` bars (default 1, 1–500) | a fixed % (0.01–100) |
| `falls_by_pct` | falls by % | state | `lookback` bars | a fixed % |
| `converges_with` | converges with | state | `tolerancePct` (default 0.5, 0.01–10) | an indicator; **price-scale left side only** |

### 5.4 Smart defaults (`defaultRule`)
Picking a left indicator gives a working rule straight away:

| Left indicator | Default rule |
| --- | --- |
| Price | crosses above **EMA(20)** |
| Volume | crosses above **2× average volume(20)** |
| Average volume | is above **1,00,000** |
| SMA(20) | crosses above **SMA(50)** |
| EMA(20) | crosses above **EMA(50)** |
| RSI(14) | is below **30** |
| MACD line | crosses above **MACD signal line** |
| lower Bollinger Band | crosses above **price** |
| SuperTrend / VWAP | crosses below **price** |
| ATR(14) | is above **2% of the stock's price** |
| Stochastic %K | crosses above **20** |

The builder starts with **RELIANCE price crosses above ₹2,850 on the daily chart**.

---

## 6. Editing behaviour (`condEdit.ts`)

Each card is a **draft**:

```ts
type CondDraft = {
  cond: StrategyCondition          // the engine-ready JSON
  text: Record<string, string>     // raw text of number boxes, keyed by path ('left.period', 'right.value', 'lookback', …)
  saved: Record<string, Rule>      // last rule per left indicator
  savedCompare?: CompareCondition  // last "Compare two stocks" setup
}
```

- **Half-typed numbers never reach the model.** Typing stores the raw text. `cond` only
  updates once the text parses as a number (`parseNum` ignores `,` spaces `₹` `%` `×`).
  Blank shows *"Required."*; junk shows *"Enter a number."*
- **Remembered values.** Switching the left indicator saves the current rule under the old
  indicator. Switching back restores it instead of the default. The same goes for Compare
  two stocks.
- **Changing comparator** adapts the right side:
  - to rises/falls by % → right becomes a fixed **2%** (kept if it already was a %)
  - from a % comparator back → the indicator's default right side
  - to converges with → right becomes an indicator (the default partner, else EMA(50))
- **Picking the same indicator on both sides** uses a distinct partner (EMA(20) vs EMA(50)),
  not an identical copy.
- **Volume on the right** gets a multiplier box (2× for Average volume, 1× for Volume).
- **Fixed value** fills a sensible level: the default rule's value, else the stock price
  (price scale), 50 (percent), 1,00,000 (volume) or 0.
- Raw text for inputs that no longer exist is dropped when the structure changes.
- **One join** for the whole strategy: every AND/OR control shows and sets the same value.
  Condition 1 can't be removed.
- **Every form edit is written to the selected draft's spec** (`specFromForm` → `updateSpec`).
  Edits are ignored unless the strategy is a draft. If the spec then differs from the kept
  paper run, activation is blocked until it matches again.

---

## 7. Validation (`validateCondition` + `draftIssues`)

Errors appear in red under the field they belong to, and **Start paper run** is disabled
until every condition is clean and the whole spec validates (§7.1).

| Rule | Message |
| --- | --- |
| Symbol empty | Pick a stock symbol. |
| Param missing / not whole / out of range | "Period is required." / "… must be a whole number." / "… must be between 2 and 500." |
| MACD slow ≤ fast | Slow period must be longer than fast. |
| Multi-line indicator without a line | Pick a line. |
| Multiplier outside 0.1–100 | Multiplier must be between 0.1 and 100. |
| Indicator not allowed on timeframe | VWAP's hint, or "X is not available on this timeframe." |
| Comparator not allowed for left side | "converges with" only works on price-scale indicators. |
| % comparator with an indicator on the right | A percent move needs a fixed percentage. |
| % outside 0.01–100 / lookback outside 1–500 | Range messages |
| converges with + fixed value | Converges with needs an indicator to converge with. |
| Tolerance outside 0.01–10 | Range message |
| Right indicator on a different scale | "RSI is on a different scale from Price." |
| Both sides identical | Both sides are identical, so this never changes. |
| Percent-scale level outside 0–100 | Level must be between 0 and 100. |
| Negative price/volume level | Level cannot be negative. |
| Compare: second stock empty / same as first | Pick a second stock. / Pick two different stocks. |
| Compare: % outside 0.01–100 | Range message |

### 7.1 Whole-strategy validation (`validateSpec`)

Returns `{ path, severity, message }[]`. Errors block a paper run and activation.

| Errors | Path |
| --- | --- |
| Any condition error above | `conditions.N.<field>` |
| A condition symbol (or second stock) not in the instrument list | `conditions.N.symbol` / `.symbol2` |
| Action symbol empty or not listed | `action.symbol` |
| Fixed quantity not a whole number ≥ 1 | `action.sizing.qty` |
| Take-profit / stop-loss enabled but outside 0.01–100 % | `exits.takeProfitPct` / `exits.stopLossPct` |
| Risk ceiling ≤ 0, or above the paper capital | `riskCeiling` |
| Paper capital ≤ 0 | `paperCapital` |
| Window start not before end, bad HH:MM, or no days | `window.*` |
| More than 3 conditions, or none in condition mode | `conditions` |

| Warnings | |
| --- | --- |
| Two "crosses" conditions joined with AND (rarely true on the same bar) | `join` |
| Every condition on Daily: about 3 checks in a 3-day run | `conditions` |
| Mixed timeframes: evaluated at the fastest one | `conditions` |

---

## 8. The sentence generator

Built from the model in `conditions.ts` (`conditionsSentence`, `conditionParts`,
`indicatorLabel`) plus the rest of the strategy in `useApp.ts` (`previewParts`).

- **Indicator labels:** `EMA(20)`, `RSI(14)`, `MACD(12, 26, 9) signal line`,
  `lower Bollinger Band(20, 2)` (Bollinger puts the line first), `price`.
- **Values** use the left side's unit: `₹2,850` for price scale, plain numbers otherwise.
- **Right-side indicators** read "crosses above its EMA(50)". Multipliers read "2× its average volume(20)".
- **Percent moves:** "rises by 2% over 1 bar" / "over 5 bars".
- **Converges with:** "… converges with its EMA(50) (within 0.5%)".
- **Compare two stocks:** "RELIANCE outperforms TCS by 2%" / "underperforms".
- **Joins** are lower-case: "… and …", "… or …".
- A **symbol repeated** from the previous condition isn't said again.
- **Timeframe:** if every condition uses the same one, it's said once at the end ("on the daily
  chart"); otherwise each condition names its own.
- Then: time window (if on) → action (buy/sell, "a volatility-adjusted quantity" or "N
  shares", symbol) → "risking no more than ₹X on the trade" → exits (whichever are on).

`strategySentence(spec)` in `strategy.ts` writes the whole sentence; the builder preview, the
Strategies cards and the Live Monitor all use it.

---

## 9. Lifecycle: draft → paper run → paper complete → live

```
 draft ──start paper──▶ paper_running ──(engine: 3 trading days)──▶ paper_complete ──activate──▶ live ◀──▶ paused
   ▲  ◀──────stop (run discarded)──────┘                                  │                      │
   └──────────────────────────────── edit (paper run kept) ◀──────────────┴──────────────────────┘ (from live)
```

`transition(strategy, action, ctx)` in `lifecycle.ts` is pure and returns the strategy
unchanged, with a reason, when an action isn't allowed.

- **draft → paper_running** (Start paper run): needs zero validation errors. Creates a
  `PaperRun` bound to `specHash(spec)`.
- **paper_running → draft** (Stop paper run): discards the run.
- **paper_running → paper_complete**: only via the engine, when the run has
  `tradingDaysCompleted ≥ max(target, 3)`.
- **paper_complete → live** (Activate): requires a complete paper run whose `specHash` equals
  the current spec's, ≥ 3 trading days and zero validation errors. Assigns an Algo-ID and starts
  a live run.
- **live ↔ paused**: pause / resume from the Live Monitor. Resuming continues from now; the
  paused period isn't caught up.
- **live or paper_complete → draft** (Edit Strategy): allowed. The paper run is kept, but
  activation stays blocked until the spec's hash matches it again, so restoring the exact
  tested spec lets you re-activate without another run.
- **Locked** (`isLocked`): paper_running, live and paused; `updateSpec` ignores them. The
  builder form is also read-only for paper_complete until you press Edit.

**In the rest of the app**
- **Strategies page**: one card per strategy (status chip: Draft / Paper run / Paper done /
  Active / Paused). "New strategy" creates a new draft. Drafts and paper-stage strategies open
  in the builder with their own spec; live and paused ones open the Live Monitor.
- **Live Monitor**: lists every strategy with a paper or live run. The decision feed, position,
  P&L and chart come from that run's `PaperEvent`s and `PaperPosition`.
- **Audit log**: every fill, exit and rejection from paper and live runs, with `mode: 'paper' | 'live'`.
- **Settings → Deactivate all**: live runs stop trading (no catch-up afterwards).

---

## 10. The paper-run engine (`src/engine/`)

Pure and deterministic: no `Date.now()`, `Math.random()` or storage inside it. Time, market
data and session state are passed in, so the same feed and inputs replay to identical events.

### 10.1 Market data (`feed.ts`, `market.ts`)
- `MarketFeed`: `getBars(symbol, timeframe, count, atTime)` and `getQuote(symbol, atTime)`.
  `FixtureFeed` generates a seeded 1-minute path per symbol and trading day (aggregated to
  5m / 15m / 1h / 1D). A Kite feed can implement the same interface later.
- Session **09:15–15:30 IST, Mon–Fri**, with a **stub** holiday list. Entries are rejected from
  **15:00** (square-off window); open positions are force-closed at **15:15**.

### 10.2 Indicators and evaluation (`indicators.ts`, `evaluate.ts`)
- All 12 registry indicators as bar-aligned series with `null` during warm-up: price, volume,
  average volume, SMA, EMA, RSI (Wilder), MACD (3 lines), Bollinger Bands (population SD),
  SuperTrend, VWAP (resets each session), ATR (Wilder), Stochastic. `warmupBars()` says how much
  history each needs.
- **Events** (crosses above/below) compare bar *i−1* with *i*: true only on the flip bar.
  **States** are judged on bar *i*. Any warm-up value makes a condition false.
- `explainCondition` also returns a reason, e.g. *"RSI(14) was 28.4, below your 30."*

### 10.3 Stepping a run (`paper.ts`)
`stepPaperRun(run, spec, feed, now)` walks minute by minute from the run's cursor to `now`,
only while the market is open:
1. **Exits** on an open position, every minute: take-profit, stop-loss (against the quote),
   and square-off at 15:15.
2. On **evaluation minutes** (each completed bar of the strategy's fastest timeframe; daily-only
   strategies at 14:30) the pipeline runs, each step an event with a reason:
   **Scan → Signal → Validation → Sizing → Compliance → Simulated fill**.
3. **Rejections** are events too: outside your time window, square-off window, duplicate within
   30 s, position already open (one per strategy, no pyramiding), risk ceiling breach, quantity
   below one share, not enough capital, failed pre-trade check, no quote.
4. At 15:30 a day counts if the run was running at the open (full sessions only). The run
   completes after `max(targetTradingDays, 3)` days.

### 10.4 Sizing (`sizing.ts`)
```
riskPerShare = price × (stop-loss on ? stopLossPct / 100 : 1)   // no stop: the ceiling caps trade value
maxQtyByRisk = floor(riskCeiling / riskPerShare)
Auto:  finalQty = floor(min(maxQtyByRisk × avgATR / currentATR, maxQtyByRisk))   // ATR(14), avg of last 20
Fixed: reject if qty × riskPerShare > riskCeiling
```
Never resizes silently. Returns `{ baseQty, atrRatio, maxQtyByRisk, finalQty, reason }`.

### 10.5 Fills, costs and compliance
- Fill at the quote right after the signal bar, ± **0.05 %** slippage (`SLIPPAGE_PCT`).
- Costs per leg in `costs.ts`, all labelled assumptions: brokerage min(₹20, 0.03 %), STT 0.025 %
  (sell), exchange 0.00297 %, SEBI ₹10/crore, stamp 0.003 % (buy), GST 18 %. Net P&L is after costs.
- `preTradeChecks` (broker active, static IP, 2FA, Algo-ID) is shared with live mode; in paper
  mode Algo-ID reads **"n/a (paper)"**.

### 10.6 Running in the app (`usePaperRunner.ts`)
Every second the runner advances the clock and steps every running paper run and live run.
With the dev-only **`?paperSpeed=N`**, time runs N× faster and closed-market periods are skipped
(e.g. `?paperSpeed=600` finishes a 3-day run in about two minutes).

---

## 11. Known limitations and quirks

- **Market data is a fixture.** The fixture feed's days are independent seeded paths, not real
  prices. Live strategies also trade through the paper engine (simulated fills) until a broker
  integration exists.
- The holiday list is a **stub**; replace it with the exchange's published calendar.
- A real-time paper run takes **3 real trading days** (use `?paperSpeed` in development).
- Strategies live in this browser's `localStorage` only; there's no server or sync.
- Only 6 instruments. Free-typed symbols outside the list are rejected by validation.
- There's no UI to delete or duplicate a strategy yet (the model helpers exist).
- Validation issues, paper progress and the report are plain text until the UI pass.
- The compliance rail always shows **ZR••••4471** (Zerodha), even if another broker is connected.
- A new condition always starts on the **Daily** timeframe rather than copying condition 1's.
- Paper capital is fixed at the default ₹5,00,000 (not editable in the UI).

---

## 12. Tests

`npm test` (Vitest). The builder- and engine-related files:

- **`conditions.test.ts`**, **`condEdit.test.ts`**: the condition model, validation,
  sentences and editing helpers.
- **`strategy.test.ts`**: `specHash` over the whole spec, the pure helpers, the store
  (round trip, corrupt data, throwing storage) and `validateSpec` errors and warnings.
- **`engine/indicators.test.ts`**: every indicator against hand-computed values, warm-up
  counts, cross detection on the exact flip bar, event vs state, AND/OR, immediate mode.
- **`engine/paper.test.ts`**: market calendar, signal bar and fill, every rejection reason,
  stop / target / square-off and short exits, sizing cases, costs and slippage, compliance,
  deterministic replay (one step or many), a 3-day run completing with a report.
- **`lifecycle.test.ts`**: every transition rule, spec-hash re-activation, locking, the
  form ↔ spec conversion, the paper clock and the runner.

There are no component tests for `Builder.tsx` itself.

---

## 13. Suggested next steps for the builder

1. **UI pass** for validation issues, paper-run progress and the report (currently plain text).
2. A real **broker feed** behind `MarketFeed` (Kite first) and real order placement for live mode.
3. Delete / duplicate strategies from the UI; editable paper capital.
4. Official exchange holiday calendar.
5. Component tests for the builder and an e2e flow (Playwright) in CI.
