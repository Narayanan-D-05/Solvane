/**
 * What a person or an agent can do with Solvane, returning plain data. Amounts are
 * decimal USDC. "yes" pays if SOL ends below the strike, "no" if at or above.
 */
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { premiumForPayout, price, quotePremium, type Side } from "./math.ts";
import * as floor from "./program.ts";
import { send, vaultAddresses } from "./node.ts";

export type Outcome = "yes" | "no";
const side = (o: Outcome): Side => (o === "yes" ? "below" : "atOrAbove");

const usdc = (base: number) => base / floor.USDC;
const units = (v: number) => Math.round(v * floor.USDC);
const round = (v: number, places = 4) => Number(v.toFixed(places));
const iso = (ts: number) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");
const now = () => Math.floor(Date.now() / 1000);

export async function spotPrice(c: Connection) {
  const key = new PublicKey(process.env.PRICE_ACCOUNT || floor.SOL_USD_PRICE_ACCOUNT);
  const a = await c.getAccountInfo(key);
  if (!a || !a.owner.equals(floor.PYTH_RECEIVER_ID)) return null;
  const p = floor.decodePriceUpdate(a.data);
  return { usd: round(p.price), publishedAt: iso(p.publishTime), source: "Pyth on-chain account" };
}

function describe(m: floor.Market) {
  const t = now();
  const tradable = m.status === "open" && t < m.expiryTs - m.tradingCutoffSecs;
  return {
    market: m.address.toBase58(),
    question: `Will SOL be below $${m.strike} at ${iso(m.expiryTs)}?`,
    strikeUsd: m.strike,
    expiresAt: iso(m.expiryTs),
    secondsLeft: Math.max(m.expiryTs - t, 0),
    status: m.status,
    tradable,
    /** The pool's current probability, which is also the price of $1 of payout before fees. */
    chanceOfYes: tradable ? round(price(m, t)) : null,
    volumeUsdc: usdc(m.collected),
    resolvedPriceUsd: m.status.startsWith("resolved") ? m.resolvedPrice : null,
  };
}

export async function listMarkets(c: Connection, includeEnded = false) {
  const all = (await Promise.all(vaultAddresses().map((v) => floor.fetchMarkets(c, v)))).flat();
  return all
    .filter((m) => includeEnded || m.status === "open")
    .sort((a, b) => a.expiryTs - b.expiryTs || b.strikeRaw - a.strikeRaw)
    .map(describe);
}

export interface Order {
  market: string;
  outcome: Outcome;
  /** Exactly one of these. */
  payoutUsdc?: number;
  premiumUsdc?: number;
}

async function price_(c: Connection, o: Order) {
  const m = await floor.fetchMarket(c, new PublicKey(o.market));
  const t = now();
  if (m.status !== "open") throw new Error(`market is ${m.status}, not open`);
  if (t >= m.expiryTs - m.tradingCutoffSecs) throw new Error("trading is closed for this market");
  if ((o.payoutUsdc === undefined) === (o.premiumUsdc === undefined)) {
    throw new Error("give either a payout or a premium, not both");
  }
  const amount = o.payoutUsdc ?? o.premiumUsdc!;
  if (!(amount > 0)) throw new Error("amount must be greater than zero");
  const premium =
    o.premiumUsdc !== undefined
      ? units(o.premiumUsdc)
      : premiumForPayout(m, side(o.outcome), units(amount), m.feeBps, t);
  if (premium === null) throw new Error("the pool cannot supply that payout");
  if (premium < 100_000) throw new Error("the minimum premium is 0.10 USDC");
  const payout = quotePremium(m, side(o.outcome), premium, m.feeBps, t);
  if (payout === null) throw new Error("trade too large for this pool");
  return { m, premium, payout };
}

export async function quote(c: Connection, o: Order) {
  const { m, premium, payout } = await price_(c, o);
  return {
    market: o.market,
    question: describe(m).question,
    outcome: o.outcome,
    paysIf: o.outcome === "yes" ? `SOL ends below $${m.strike}` : `SOL ends at or above $${m.strike}`,
    premiumUsdc: usdc(premium),
    maxLossUsdc: usdc(premium),
    payoutUsdc: usdc(payout),
    profitIfRightUsdc: usdc(payout - premium),
    pricePerDollar: round(premium / payout),
    note: "Fixed payout, not a price guarantee. Cannot be sold back before expiry.",
  };
}

export async function buy(
  c: Connection,
  owner: Keypair,
  o: Order & { maxPremiumUsdc: number; slippagePercent?: number },
) {
  const { m, premium, payout } = await price_(c, o);
  if (premium > units(o.maxPremiumUsdc)) {
    throw new Error(`costs ${usdc(premium)} USDC, above the ${o.maxPremiumUsdc} USDC limit`);
  }
  const min = Math.floor(payout * (1 - (o.slippagePercent ?? 1) / 100));
  const signature = await send(
    c,
    [floor.computeLimit(300_000), floor.buy(owner.publicKey, m, side(o.outcome), premium, min)],
    [owner],
  );
  return {
    signature,
    outcome: o.outcome,
    paidUsdc: usdc(premium),
    minimumPayoutUsdc: usdc(min),
    position: (await positions(c, owner.publicKey)).find((p) => p.market === o.market),
  };
}

function owed(m: floor.Market, p: floor.Position) {
  if (m.status === "open") return null;
  if (m.status === "void") return p.paid;
  return m.status === "resolvedBelow" ? p.payoutBelow : p.payoutAbove;
}

export async function positions(c: Connection, owner: PublicKey) {
  const found = await floor.fetchPositions(c, { owner });
  return Promise.all(
    found.map(async (p) => {
      const m = await floor.fetchMarket(c, p.market);
      const due = owed(m, p);
      return {
        ...describe(m),
        paidUsdc: usdc(p.paid),
        yesPayoutUsdc: usdc(p.payoutBelow),
        noPayoutUsdc: usdc(p.payoutAbove),
        claimableUsdc: due === null ? null : usdc(due),
      };
    }),
  );
}

export async function claim(c: Connection, owner: Keypair, market: string) {
  const m = await floor.fetchMarket(c, new PublicKey(market));
  const position = floor.addresses.position(m.address, owner.publicKey);
  const account = await c.getAccountInfo(position);
  if (!account) throw new Error("this wallet holds no position in that market");
  if (m.status === "open") throw new Error("the market has not been resolved yet");
  const due = owed(m, floor.decodePosition(position, account.data))!;
  const signature = await send(
    c,
    [floor.createAta(owner.publicKey, m.usdcMint, owner.publicKey), floor.claim(m, owner.publicKey)],
    [owner],
  );
  return { signature, receivedUsdc: usdc(due) };
}

export async function vaultStatus(c: Connection) {
  return Promise.all(
    vaultAddresses().map(async (address) => {
      const v = await floor.fetchVault(c, address);
      const idle = await floor.fetchTokenBalance(c, floor.addresses.vaultUsdc(address));
      const budget = Math.floor((v.epochStartNav * v.params.lossBudgetBps) / 10_000);
      return {
        vault: address.toBase58(),
        idleUsdc: usdc(idle),
        deployedUsdc: usdc(v.deployed),
        openMarkets: v.openMarkets,
        epoch: v.epoch,
        lossBudgetUsdc: usdc(budget),
        lossBudgetUsedUsdc: usdc(v.epochAllocated),
        lifetimeFeesUsdc: usdc(v.totalFees),
        paused: v.paused,
      };
    }),
  );
}

export async function walletBalances(c: Connection, owner: PublicKey) {
  const mint = (await floor.fetchVault(c, vaultAddresses()[0])).usdcMint;
  return {
    address: owner.toBase58(),
    sol: (await c.getBalance(owner)) / 1e9,
    usdc: usdc(await floor.fetchTokenBalance(c, floor.ata(mint, owner))),
  };
}
