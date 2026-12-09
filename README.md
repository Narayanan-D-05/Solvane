# Solvane

**If SOL ends below $X at 18:00 UTC on your date, you receive $Y in USDC.**

Solvane sells fixed-payout downside cover on SOL, priced by a dynamic
[pm-AMM](https://www.paradigm.xyz/2024/11/pm-amm) and resolved by Pyth. You pay a premium
up front, and that is the most you can lose. Underwriters supply the pools through a vault
whose loss per epoch is capped by the program.

Status: **unaudited hackathon software, deployed on devnet only** (vault
`DHhC7TyyWNEfVW194PyjBoym3HkUgestjRzHLchFNKDU`, test USDC mint
`3AkfU8qWzvr39SPoXR2ss3bfYxbao29fR1QVxwBTscUb`). It is a
fixed-payout market, not insurance, and not a price guarantee.

Program ID: `4M8pxdvdBuCFUhig7vmLSC28Nf4PHXuxoUWR9WtvhKBU`

The project was previously called Floor. Commands, code names and environment variables still
use `floor` (`floor` CLI, `floor_*` MCP tools, `FLOOR_*` variables, the published `floor-sol`
package and the on-chain program).

## Architecture

Every client goes through the same TypeScript SDK, which builds the program's instructions and
mirrors its pricing for quotes. The program holds all funds and enforces every rule; the keeper
and indexer are conveniences that anyone could replace.

```mermaid
flowchart LR
  subgraph People["People and agents"]
    Trader["Trader or hedger"]
    LP["Liquidity provider"]
    Agent["Claude Code or other MCP agent"]
  end

  subgraph Clients["Clients (TypeScript)"]
    Web["Web app: React, Tailwind, Motion"]
    CLI["floor CLI"]
    MCP["floor MCP server"]
  end

  SDK["SDK: accounts, instructions, pm-AMM quote math"]

  subgraph Offchain["Off-chain services"]
    Keeper["Keeper: open ladders, resolve, settle, auto-claim"]
    Indexer["Indexer: stats, bot and team volume split"]
  end

  subgraph Chain["Solana"]
    Program["Solvane program (Anchor)"]
    Vault[("Vault: USDC, shares, loss budget")]
    Markets[("Markets: pm-AMM pool per price line")]
    Positions[("Positions: fixed payouts")]
    PythAcct[("Pyth price account: SOL/USD")]
  end

  Hermes["Pyth Hermes: historical price updates"]
  Coinbase["Coinbase candles: chart and volatility only"]

  Trader --> Web
  LP --> Web
  Agent --> MCP
  Web --> SDK
  CLI --> SDK
  MCP --> SDK
  Keeper --> SDK
  Indexer --> SDK
  SDK -- "RPC: read accounts, send transactions" --> Program
  Program --> Vault
  Program --> Markets
  Program --> Positions
  Program -- "reads price at open and expiry" --> PythAcct
  Keeper -- "fetch update at expiry" --> Hermes
  Web -. "reference chart" .-> Coinbase
  Keeper -. "volatility estimate" .-> Coinbase
```

## A market from start to finish

```mermaid
sequenceDiagram
  autonumber
  actor LP as Liquidity provider
  actor User as Trader
  participant App as Web app or CLI
  participant Prog as Solvane program
  participant Keeper
  participant Pyth as Pyth

  LP->>Prog: deposit USDC into the vault (between epochs)
  Keeper->>Prog: create_market(strike, expiry, allocation)
  Prog->>Pyth: read current SOL price
  Prog->>Prog: check loss budget, price the pool from spot and volatility
  User->>App: pick a price line, Yes or No, and an amount
  App->>App: quote: you pay X, you get Y if right
  App->>Prog: buy(side, premium, minimum payout)
  Prog->>Prog: swap on the pm-AMM, check solvency, record fixed payout
  Prog-->>User: position saved, premium is the most you can lose
  Note over Prog: Trading stops shortly before expiry
  Keeper->>Pyth: fetch the first price update at or after expiry
  Keeper->>Prog: resolve(price update)
  alt price on time and precise
    Prog->>Prog: outcome is Yes (below) or No (at or above)
  else late or too uncertain
    Prog->>Prog: void, everyone is refunded
  end
  Keeper->>Prog: settle_market: underwriter share returns to the vault
  User->>Prog: claim: fixed payout or refund in USDC
  LP->>Prog: withdraw shares (between epochs)
```

The diagram sources are in [docs/diagrams](docs/diagrams). The videos use the same architecture diagram, and split the sequence into two parts so it stays readable.

## What the program makes impossible

| Guarantee | How it is enforced | Test (`programs/floor/tests/`) |
|---|---|---|
| No liquidation; max loss is the premium | Premium paid up front; no margin account exists | `g1_no_liquidation_and_g2_fixed_payout` |
| Payout fixed at purchase | Payout units are stored in the buyer's position and redeem 1:1 | same |
| No admin-decided outcome | `resolve` takes no authority and accepts only the first Pyth update at or after expiry | `g3_only_the_first_oracle_update_after_expiry_resolves` |
| Bad oracle fails safe | Late (>60 s) or wide-confidence price voids; premiums refund in full. No resolution for 24 h: anyone can void | three `g4_*` tests |
| Underwriters cannot exceed the loss budget | Allocations per epoch are capped at `loss_budget_bps` of starting NAV; the budget is immutable | `g5_allocation_beyond_loss_budget_is_rejected`, `g5_worst_case_loss_stays_within_budget` |
| Atomic purchase | One instruction: pay and receive, or nothing | `g6_failed_purchase_leaves_no_partial_state` |
| Pause never traps funds | Pause blocks purchases, deposits and new markets only | `pause_blocks_new_risk_only` |

Additionally, `solvency.rs` runs 150 randomised markets (about 5,600 trades) under all three
outcomes and checks every claim is paid in full, and that dust-sized trades cannot buy a
guaranteed payout for less than its value.

## How it works

- Each market has two sides, *below strike* and *at or above*. The cover is the *below* side.
  The other side exists so the price can move both ways. There is no selling back; buying the
  opposite side offsets a position.
- A market opens at the probability implied by the live Pyth price and the vault's volatility
  setting, computed on-chain. The operator picks the strike and expiry, not the price.
- Liquidity decays as `L = L0 * sqrt(T - t)`, releasing reserves to underwriters over time.
- Solvency invariant, checked on every purchase, for each side:
  `sold + underwriter residual + reserve <= allocation + premiums - fees`.
- Underwriters deposit and withdraw only while no market is unsettled, so the vault's value
  is its actual USDC balance.

## Backtest: underwriting loses money against arbitrage

`npm run backtest`, 2026-08-21 to 2026-11-28, $3,000 vault, daily markets, vol multiplier 1.2.
Prices are Coinbase 15-minute candles; flow is simulated.

| Scenario | 10% budget, 1% fee | 10%, 5% fee | 2%, 1% fee | 2%, 5% fee |
|---|---|---|---|---|
| Hedgers only, nobody reprices | +136% | +146% | +37% | +39% |
| Arbitrage only | -86% | -77% | -32% | -25% |
| Hedgers and arbitrage | -83% | -64% | -29% | -15% |

- The loss budget was never exceeded in any run. It limits the speed of loss, not the outcome.
- Fees do not cover the arbitrage loss inherent in the pool design.
- The "hedgers only" gains are not good news: with nobody pushing the price back down, each
  buyer pays more than the last, so the vault profits from overpriced cover.
- The arbitrageur is idealised (reprices every 15 minutes using the same volatility model), so
  treat these figures as a stress case, not a forecast.

## Layout

| Path | Contents |
|---|---|
| `programs/floor` | Anchor program and LiteSVM tests |
| `sdk` | TypeScript accounts, instructions and quote math |
| `cli` | `quote`, `buy`, `positions`, `claim`, `lp`, `admin` |
| `keeper` | Resolve, void, settle, auto-claim, open strike ladders, optional repricing bot |
| `indexer` | Traction stats, with team and bot volume separated |
| `web` | React, Tailwind and Motion app: markets with price charts, trading, portfolio, liquidity, activity, risks |
| `backtest` | Historical replay |

## Run it

Requirements: Node 22+, and for the program Linux or WSL with Rust and the Agave tools
(`cargo-build-sbf`). Anchor CLI is not needed.

```sh
npm install
npm run build:program     # SBF binary (SBPF v0)
npm run test:program      # program tests; build first
npm run test:sdk          # client against program-generated accounts
npm run typecheck
npm run backtest
npm run e2e               # local validator, SDK, CLI and keeper; about 13 minutes
```

The npm scripts that touch the program call `wsl`. On Linux run
`bash scripts/wsl.sh <command>` instead.

## Test the whole flow locally

Needs the program built once (`npm run build:program`). Runs on Windows with WSL.

1. Terminal 1: `npm run demo`. Wait for `DEMO CHAIN READY`. It starts a local chain with a
   vault, five markets around the live SOL price that expire in 12 minutes, a trading bot, the
   keeper and the indexer. Leave it running.
2. Terminal 2: `npm run web:demo`. The app opens in your browser.
3. **Connect wallet**, choose **Local test wallet**.
4. **Markets**: choose a market, pick **Yes** or **No**, tick the statement and buy.
5. **Portfolio** shows the position. **Liquidity** shows the loss budget used.
6. After expiry, wait about 30 seconds for `settle market` in terminal 1. Terminal 1 also says
   which markets "Yes" wins.
7. **Portfolio**: claim winning positions and close losing ones.
8. **Liquidity**: **Withdraw all**.
9. **Activity** shows volume, trades, and bot activity separately from other users.

Ctrl+C in terminal 1 stops the chain; running `npm run demo` again starts fresh (restart
`web:demo` too). The test wallet exists only when the app points at a local RPC. Set
`DEMO_MINUTES` inside WSL to change the expiry (minimum 11).

## Use it from the terminal and Claude Code

### Terminal

Run `npm link` once in this folder to get a `floor` command everywhere. Without it, use
`node bin/floor.mjs`. Add `--demo` to use the chain from `npm run demo`; otherwise it uses `.env`.

```sh
floor markets --demo
floor quote --demo --market 1 --side yes --payout 10
floor buy   --demo --market 1 --side yes --payout 10 --yes
floor positions --demo
```

### Claude Code (MCP)

[.mcp.json](.mcp.json) registers the server for this folder: start `claude` here, approve
`floor`, and ask for example "show the Solvane markets and quote a $10 Yes on the middle one".
To use it from any project:

```sh
claude mcp add floor --scope user -e FLOOR_DEMO=1 -- node <path to this folder>/bin/floor-mcp.mjs
```

Tools: `floor_status`, `floor_markets`, `floor_quote`, `floor_positions`, `floor_vault`,
`floor_buy`, `floor_claim`.

| Variable | Default | Meaning |
|---|---|---|
| `FLOOR_DEMO` | `1` in `.mcp.json` | Use the local demo chain and its test wallet. Remove to use `.env` or `RPC_URL`, `VAULTS`, `KEYPAIR` |
| `FLOOR_ALLOW_TRADING` | `0` | `1` enables `floor_buy` and `floor_claim` |
| `FLOOR_MAX_PREMIUM_USDC` | `5` | Ceiling per purchase, whatever the agent asks for |

The ceiling is per purchase, not a total budget. On a real network, use a separate wallet
holding only what you are willing to lose, and keep approving each purchase when Claude Code asks.
An agent with shell access could also run the CLI or read the key file, so these settings
limit mistakes, not a hostile agent. `npm run test:mcp` checks the server against the demo.

### npx

Inside this folder, `npx floor --help` works as is. To run it from anywhere, build the
`floor-sol` package (`npm run package`), then:

```sh
npx -y -p <folder>/dist/floor-sol-0.1.0.tgz floor-sol markets --demo
```

`--demo` needs `FLOOR_HOME=<folder>` when run this way. The package is **not published**. To
publish it, run `npm publish ./dist/npm` while logged in to npm; after that `npx floor-sol`
works on any machine. Do not use `npx floor` outside this folder: that npm name belongs to
someone else.

As an MCP server (on Windows the `cmd /c` is required):

```sh
claude mcp add floor -e FLOOR_DEMO=1 -e FLOOR_HOME=<folder> -- cmd /c npx -y -p <folder>/dist/floor-sol-0.1.0.tgz floor-mcp
```

`npm run test:mcp -- dist/floor-sol-0.1.0.tgz` tests the packaged server.

## Deploy

1. Copy `.env.example` to `.env`.
2. Back up `keys/floor-keypair.json`. It is git-ignored and controls the program address.
3. Fund a deployer (`keys/wallet.json`). Program rent is about 5 SOL, plus fees and market accounts.
4. Devnet no longer accepts SBPF v0 programs, so build a v3 copy for deployment (tests keep using v0):
   `wsl -e bash scripts/wsl.sh bash -c 'cargo-build-sbf --arch v3 --manifest-path programs/floor/Cargo.toml --sbf-out-dir $HOME/floor-target/deploy-v3'`
   then, inside WSL:
   `solana program deploy ~/floor-target/deploy-v3/floor.so --program-id keys/floor-keypair.json -k keys/wallet.json -u devnet`
5. `npx tsx scripts/devnet-setup.ts` creates a test USDC mint, a vault funded with 20,000 of it, and
   a ladder of markets with one expiry per day for the next week. It prints `VITE_VAULTS`.
6. Set `VAULTS` and `VITE_VAULTS`, then run `npm run keeper` (resolves and reopens markets),
   `npm run index -- --watch` and `npm run web`. On Vercel, set `VITE_CLUSTER`, `VITE_RPC_URL` and `VITE_VAULTS`.
7. Before submission, revoke the upgrade authority or move it to a multisig:
   `solana program set-upgrade-authority <program id> --final`.

Resolution on a real cluster needs a **Pyth API key** (`PYTH_API_KEY`): the history endpoints
reject unauthenticated requests. Without a resolution within 24 hours, markets can only be voided.

For a weekly Friday expiry, create a second vault and list it in `WEEKLY_VAULTS`: epochs are
per vault, so overlapping expiries need separate vaults.

## Differences from upstream pm-AMM

The pricing math (`programs/floor/src/amm`) is vendored from
[Mattdgn/pm-amm](https://github.com/Mattdgn/pm-amm) at `3faa955` (MIT), with its 32 unit tests.
The instructions are new.

| | Upstream | Solvane |
|---|---|---|
| Fee | none | configurable, to underwriters |
| Resolution | market authority picks the winner | permissionless, Pyth only, with void path |
| Opening price | 50% | from oracle price, strike and volatility |
| Collateral at skewed prices | deposits size reserves by pool value | larger reserve never exceeds collateral |
| Liquidity | any LP, per-share accrual | one vault per market, per-epoch loss budget |
| Outcome claims | SPL tokens | program-owned positions, so voids refund exactly |

## Trust assumptions and known limits

- The operator chooses strikes, timing and volatility (30% to 300%). A dishonest operator could
  open mispriced markets and trade against them, taking up to the loss budget **each epoch**.
- The pool price moves only on trades. It does not follow the oracle between trades.
- A void is triggered by the single qualifying price. Anyone holding the winning side has 24 h to
  resolve before anyone else can void.
- The web region block is client-side only, and off unless configured.
- No MCP server. LP and vault logic live in one program, not a separate `strike_vault`.
- Resolution through Pyth's receiver (posting a historical update) has not been exercised against
  a live cluster.

## License

MIT. Vendored math: MIT, © MattDgn, see `programs/floor/src/amm/LICENSE-pm-amm`.
