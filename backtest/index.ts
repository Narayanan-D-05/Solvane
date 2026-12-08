/**
 * Replays SOL/USD history through the same pricing and vault rules as the program.
 *
 *   npm run backtest -- [--days 90] [--seed 1] [--fee-bps 100] [--budget-bps 1000]
 *
 * Price data: Coinbase 15-minute candles (Pyth history needs an API key).
 * Premiums and payouts use sdk/math.ts, a floating-point mirror of the program.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchCandles, type Candle } from "../sdk/history.ts";
import {
  accrue,
  feeOn,
  openPool,
  openingProbability,
  price,
  realisedVol,
  swapIn,
  OPEN_MAX,
  OPEN_MIN,
  type Pool,
  type Side,
} from "../sdk/math.ts";

const { values: o } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "backtest"),
  options: {
    days: { type: "string", default: "90" },
    seed: { type: "string", default: "1" },
    "fee-bps": { type: "string", default: "100" },
    "budget-bps": { type: "string", default: "1000" },
    help: { type: "boolean" },
  },
});

const START_NAV = 3_000;
const BUDGET_BPS = Number(o["budget-bps"]);
const FEE_BPS = Number(o["fee-bps"]);
const OFFSETS = [-0.05, -0.025, 0];
const VOL_MULTIPLIER = 1.2;
const STEP = 900;
const CUTOFF = 600;
/** The repricing arbitrageur needs this much edge beyond the fee. */
const ARB_EDGE = 0.01;

interface Scenario {
  name: string;
  hedgersPerDay: number;
  arbitrage: boolean;
}
const SCENARIOS: Scenario[] = [
  { name: "no trading", hedgersPerDay: 0, arbitrage: false },
  { name: "hedgers only", hedgersPerDay: 12, arbitrage: false },
  { name: "arbitrage only", hedgersPerDay: 0, arbitrage: true },
  { name: "hedgers + arbitrage", hedgersPerDay: 12, arbitrage: true },
];

function random(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

interface Book {
  pool: Pool;
  strike: number;
  allocation: number;
  fees: number;
  volume: number;
}

/** Move the pool towards fair value by buying the underpriced side. */
function arbitrage(b: Book, fair: number, now: number) {
  const gap = fair - price(b.pool, now);
  const margin = FEE_BPS / 10_000 + ARB_EDGE;
  if (Math.abs(gap) <= margin) return;
  const side: Side = gap > 0 ? "below" : "atOrAbove";
  const target = gap > 0 ? fair - margin : fair + margin;
  let lo = 0;
  let hi = b.allocation * 5;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const r = swapIn(b.pool, side, mid, now);
    const reached = !r || (side === "below" ? price(r.pool, now) >= target : price(r.pool, now) <= target);
    if (reached) hi = mid;
    else lo = mid;
  }
  trade(b, side, lo / (1 - FEE_BPS / 10_000), now);
}

function trade(b: Book, side: Side, gross: number, now: number): boolean {
  if (gross < 0.1) return false;
  const fee = feeOn(gross * 1e6, FEE_BPS) / 1e6;
  const r = swapIn(b.pool, side, gross - fee, now);
  if (!r) return false;
  b.pool = r.pool;
  b.fees += fee;
  b.volume += gross;
  return true;
}

function simulate(candles: Candle[], s: Scenario, days: number, seed: number) {
  const rand = random(seed);
  const byTs = new Map(candles.map((c) => [c.ts, c.close]));
  const last = candles.at(-1)!.ts;
  const lastExpiry = Math.floor((last - 18 * 3600) / 86400) * 86400 + 18 * 3600;
  let nav = START_NAV;
  let fees = 0;
  let volume = 0;
  let worst = 0;
  let breaches = 0;
  let played = 0;
  let paidOut = 0;

  for (let d = days - 1; d >= 0; d--) {
    const expiry = lastExpiry - d * 86400;
    const open = expiry - 23 * 3600; // after the one-hour withdraw window
    const history = candles.filter((c) => c.ts <= open && c.ts > open - 7 * 86400);
    const spot = byTs.get(open);
    const final = byTs.get(expiry);
    if (!spot || !final || history.length < 600) continue;
    const sigma = Math.min(3, Math.max(0.3, realisedVol(history.map((c) => c.close), STEP) * VOL_MULTIPLIER));

    const strikes = OFFSETS.map((x) => Math.round(spot * (1 + x))).filter((k) => {
      const p = openingProbability(spot, k, sigma, expiry - open);
      return p > OPEN_MIN + 0.01 && p < OPEN_MAX - 0.01;
    });
    if (!strikes.length) continue;
    const budget = (nav * BUDGET_BPS) / 10_000;
    const allocation = budget / strikes.length;
    const books: Book[] = strikes.map((strike) => ({
      pool: openPool(allocation, openingProbability(spot, strike, sigma, expiry - open), open, expiry),
      strike,
      allocation,
      fees: 0,
      volume: 0,
    }));

    for (let now = open + STEP; now < expiry - CUTOFF; now += STEP) {
      const s0 = byTs.get(now);
      if (!s0) continue;
      for (const b of books) {
        if (s.arbitrage) arbitrage(b, openingProbability(s0, b.strike, sigma, expiry - now), now);
      }
      // Hedgers arrive at random and buy cover regardless of price.
      if (rand() < s.hedgersPerDay / ((23 * 3600) / STEP)) {
        const b = books[Math.floor(rand() * books.length)];
        trade(b, "below", 1 + rand() * allocation * 0.1, now);
      }
    }

    let pnl = 0;
    for (const b of books) {
      const end = accrue(b.pool, expiry);
      const returned = (final < b.strike ? end.lpBelow : end.lpAbove) + b.fees;
      pnl += returned - b.allocation;
      paidOut += b.allocation + b.volume - returned;
      fees += b.fees;
      volume += b.volume;
    }
    if (-pnl > budget + 1e-6) breaches++;
    worst = Math.min(worst, pnl / nav);
    nav += pnl;
    played++;
  }
  return { scenario: s.name, days: played, nav, fees, volume, paidOut, worst, breaches };
}

async function main() {
  if (o.help) return console.log("npm run backtest -- [--days 90] [--seed 1] [--fee-bps 100] [--budget-bps 1000]");
  const days = Number(o.days);
  const to = Math.floor(Date.now() / 1000 / STEP) * STEP;
  const from = to - (days + 9) * 86400;
  mkdirSync("data", { recursive: true });
  const cache = `data/candles-${days}d-${new Date(to * 1000).toISOString().slice(0, 10)}.json`;
  let candles: Candle[];
  if (existsSync(cache)) candles = JSON.parse(readFileSync(cache, "utf8"));
  else {
    console.log(`fetching ${days + 9} days of 15-minute candles...`);
    candles = await fetchCandles(from, to, STEP);
    writeFileSync(cache, JSON.stringify(candles));
  }

  const results = SCENARIOS.map((s) => simulate(candles, s, days, Number(o.seed)));
  console.log(
    `\n${new Date(candles[0].ts * 1000).toISOString().slice(0, 10)} to ` +
      `${new Date(candles.at(-1)!.ts * 1000).toISOString().slice(0, 10)}, start NAV $${START_NAV}, ` +
      `loss budget ${BUDGET_BPS / 100}% per day, fee ${FEE_BPS / 100}%, vol multiplier ${VOL_MULTIPLIER}, seed ${o.seed}`,
  );
  console.table(
    results.map((r) => ({
      scenario: r.scenario,
      days: r.days,
      endNav: r.nav.toFixed(2),
      pnlPct: (((r.nav - START_NAV) / START_NAV) * 100).toFixed(2),
      fees: r.fees.toFixed(2),
      volume: r.volume.toFixed(0),
      worstDayPct: (r.worst * 100).toFixed(2),
      budgetBreaches: r.breaches,
    })),
  );
  writeFileSync("data/backtest.json", JSON.stringify(results, null, 2));
  if (results.some((r) => r.breaches > 0)) process.exitCode = 1;
}

await main();
