# Solvane — Product Requirements Document

**Version:** 0.2 (hackathon scope, one-week plan) · **Date:** 2026-11-28
**Target:** Solana Foundation *Perps and Prediction Markets* hackathon — main track ($100K: $50K / $30K / $20K) + "Best use of the pm-AMM" bounty by PREDICT ($1K, via Spark)
**Window:** one week, launches 2026-12-01. *Confirm the exact submission deadline and the rule on pre-existing code before Dec 1.*
**Infra:** OrbitFlare free hackathon RPC for keeper, indexer and app.

## 1. Summary

Solvane lets someone paid in SOL lock in a fixed downside payout for a specific date: "If SOL ends below $X on Friday at 18:00 UTC, I receive $Y." It is built on pm-AMM terminal-value markets resolved by Pyth. A capped, loss-budgeted LP vault underwrites the covers and earns fees.

**One-line test:** *What does it make impossible for the system to do wrong?* Solvane makes it impossible to be liquidated, to have the payout changed after purchase, to have an admin decide the outcome, or to have underwriters lose beyond their program-enforced budget.

## 2. Problem

Crypto-paid freelancers, DAO contributors and grant recipients receive SOL on a payday and have fiat obligations days later. Their options today are poor: sell early and lose upside, open a leveraged short and risk liquidation, or buy options that are complex, thin or unavailable. There is no one-tap, capped-loss, fixed-payout downside cover.

## 3. Users

| User | Need | Success |
|---|---|---|
| **Hedger** (primary): SOL-paid freelancer/contributor | Cover a known obligation if SOL drops before a date | Buys cover in under 60s, understands max loss = premium |
| **Underwriter**: USDC holder / DeFi LP | Earn fees with a stated loss cap | Deposits, sees NAV, loss budget used vs allowed |
| **Agent/power user** | Programmatic quote and buy | CLI/MCP returns quote and executes |

## 4. Goals and non-goals

**Goals**
1. End-to-end working cover purchase → Pyth resolution → payout on mainnet (small caps).
2. pm-AMM is the pricing and liquidity engine, not decoration.
3. Every guarantee in §6 is enforced by the program and demonstrated.
4. Real on-chain traction numbers for the pm-AMM bounty (bot volume reported separately).

**Non-goals (hackathon)**
- Proportional price floors, barrier/"touch" markets, multi-outcome markets.
- Perp delta-hedging (roadmap).
- Fiat on/off-ramps, custody beyond program-controlled USDC.
- Assets beyond SOL.

## 5. Core user flows

**F1 — Buy cover**
1. Connect wallet; choose expiry (default: next daily 18:00 UTC expiry; weekly Friday expiry also offered), strike ($X) and payout ($Y).
2. App reads the pm-AMM price of "SOL below $X at T", shows premium in USD, max loss (= premium), payout, and break-even.
3. User signs one transaction: pays premium, receives outcome tokens sized to cover payout.
4. Position appears with countdown.

**F2 — Resolution and claim**
1. At T, keeper (or anyone) calls `resolve` with a Pyth price update.
2. If price valid: market resolves; winning tokens redeem 1 USDC each.
3. If Pyth price is stale or confidence interval exceeds threshold: market voids; premiums refund pro-rata.
4. User claims payout (or auto-claim via keeper).

**F3 — Underwrite**
1. Deposit USDC into vault; receive shares.
2. Vault allocates liquidity to current markets sized from the per-epoch loss budget.
3. Fees accrue to NAV; withdrawals processed per epoch.

**F4 — CLI**: `quote`, `buy`, `positions`, `lp status`. *Stretch:* `lp deposit|withdraw`, MCP wrapper.

## 6. Guarantees (the product's core claims) and how each is enforced

| Guarantee | Enforcement | Demo proof |
|---|---|---|
| No liquidation; max loss = premium | Premium paid upfront; no margin account exists | Price spikes against user, position intact |
| Payout fixed at purchase | Outcome token count fixed in user's token account | Show tokens redeem at exactly $1 each |
| No admin-decided outcome | `resolve` accepts only a valid Pyth price at/after T; no authority path | Program has no resolve-authority key |
| Fail safe on bad oracle | Stale/wide-confidence → void + refund | Test with stale feed: refund, not payout |
| Underwriters can't exceed loss budget | Vault liquidity per market capped via `suggest_l_zero(budget, sigma)`; program rejects larger allocation | Attempt over-allocation: tx fails |
| Atomic purchase | Single transaction: pay premium + receive tokens | Failed tx leaves no partial state |

## 7. Functional requirements

**Programs (Anchor)**
- FR1: `pm_amm` fork — swap with fee (default 100 bps, configurable), fee accrues to LP side.
- FR2: Market init gated to vault/keeper; terminal-value "below strike at T" markets only.
- FR3: Permissionless `resolve` using Pyth pull oracle; staleness and confidence checks; void/refund path.
- FR4: `strike_vault` — deposit, withdraw (epoch), share accounting, NAV, allocate/sweep, per-epoch loss budget enforcement, deposit cap.
- FR5: Emergency pause that can only stop *new* purchases/deposits, never block claims or withdrawals.

**Off-chain**
- FR6: Keeper creates strike ladders per expiry, rolls, resolves, triggers vault sweep.
- FR7: Indexer + public stats page (external wallets, trades, volume, fees, NAV, loss budget used). Bot volume separated.
- FR8: Web app (F1–F3) and CLI (F4); MCP is stretch.
- FR9: Backtest script replaying Pyth history through pricing + vault logic (minimal: enough for the go/no-go call and an honest PnL figure).

## 8. Non-functional requirements

- **Security:** unaudited; deposit cap (a few thousand USDC), per-position cap, tests for rounding/overflow, no upgrade authority at submission (or documented multisig).
- **Reliability:** keeper liveness not required for safety — anyone can resolve/claim.
- **Transparency:** program IDs, source, and a risks section published; attribution to Paradigm paper and Mattdgn/pm-amm (MIT).
- **Compliance posture:** described as "fixed-payout market," not insurance; disclaimers; UI geofence; small caps.

## 9. Pricing and fit

- "SOL below X at T" is a terminal-value payoff on a roughly Brownian price — the model's intended case.
- pm-AMM price shown is the premium per $1 payout. Sigma (volatility) input for `suggest_l_zero` comes from recent Pyth data; document how it is set.
- Why not alternatives: order book empty on small weekly markets; LMSR needs per-market subsidy; constant-product bleeds LPs toward expiry; parimutuel offers no pre-expiry exit or fixed payout.

## 10. Success metrics

| Metric | Hackathon target |
|---|---|
| Resolved markets, correctly | 100% of mainnet markets (≥3 daily resolutions during the week) |
| Unique external wallets | 15–30 |
| External covers bought | 30+ |
| Fees generated | Reported honestly, however small |
| Vault: backtested net PnL | Reported even if negative; loss budget never exceeded |
| Guarantee tests passing | All 6 in §6 demonstrated |

## 11. Risks

| Risk | Mitigation |
|---|---|
| Looks like a copy of existing pm-AMM | Credit originals; README table of differences (fees, Pyth resolve, vault, keeper, mainnet) |
| Vault loses money (LVR > fees) | Backtest first; loss budget; caps; honest reporting |
| Wash volume discounted | Separate bot volume; report unique wallets |
| Premium mispriced / sigma wrong | Conservative sigma, fee floor, backtest; refresh sigma per epoch |
| Pyth edge cases | Staleness/confidence void path; tests |
| Regulatory | Caps, disclaimer, geofence, neutral language |
| Overselling "floor" | UI states: fixed payout, not a price guarantee |
| Fork cannot deploy / fee or Pyth too hard | Go/no-go gate at end of D2; fallback = plain hourly markets with fees |
| One week is too short for full scope | Cut order if behind: MCP → CLI LP commands → vault epochs (single epoch) → stats page polish. Never cut: Pyth resolve, void path, loss-budget check |
| Too few resolutions to demo/count | Daily expiries from D3, so ≥3 real resolutions happen before submission |

## 12. Milestones (one week: Dec 1–7)

- **Pre-event (Nov 28–30):** confirm deadline and the pre-existing-code rule; read the pm-AMM source and the Pyth pull-oracle Solana SDK; set up OrbitFlare RPC and wallets; wireframes; build the outreach list (Superteam, DAO contributor groups). Write submission code only if the rules allow it.
- **D1:** fork builds and deploys to devnet; fee skim; Pyth read inside `resolve`.
- **D2 (go/no-go):** stale/confidence void path and tests; quick backtest. Decision by end of day.
- **D3:** keeper (create daily ladder, resolve); mainnet deploy with caps; first live markets.
- **D4:** vault (deposit, allocate capped by `suggest_l_zero`, sweep); web app buy flow. Start outreach.
- **D5:** web app claim + LP views; CLI; stats page. *Feature freeze end of day. Milestone: 5 external users.*
- **D6:** guarantee tests (all 6 in §6), bug fixes, outreach push.
- **D7:** README, 2–3 min video (guarantee demos + live stats), submit to main track and bounty.

## 13. Demo script (≈3 min)

1. Persona: contributor paid in SOL Friday, rent Monday.
2. Buy cover: strike, payout, premium, max loss shown.
3. Guarantee demos: price spike (no liquidation); over-allocation tx rejected; stale oracle → refund.
4. Resolution via Pyth, payout claimed.
5. Stats page: real wallets, fees, vault NAV, loss budget used.
6. Why pm-AMM slide.

## 14. Open questions

1. Can the forked program be deployed to mainnet within rent/size limits?
2. Is Pyth pull-oracle reading feasible inside `resolve` in the existing program structure?
3. ~~Which expiries to offer?~~ Decided: daily + weekly. Daily is needed so markets resolve within the one-week window.
4. How is sigma sourced and bounded per epoch?
5. Which communities provide the first 15–30 real hedgers?
6. What is the exact submission deadline, and is code written before Dec 1 (beyond the MIT fork) allowed?

## 15. Post-hackathon

BTC/ETH covers → daily horizons → perp hedging of vault inventory → permissionless market factory → payroll/DAO-treasury integrations.