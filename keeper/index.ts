/**
 * Keeper: resolve, void, settle, auto-claim and open the next strike ladder.
 *
 * Nothing here is required for safety. Resolution, voiding, claiming and
 * settlement are permissionless; the keeper just does them promptly.
 *
 *   npm run keeper -- [--once] [--dry-run]
 */
import { parseArgs } from "node:util";
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { PythSolanaReceiver } from "@pythnetwork/pyth-solana-receiver";
import * as floor from "../sdk/program.ts";
import { connection, env, loadKeypair, send, usd, utc, vaultAddresses } from "../sdk/node.ts";
import { openingProbability, price as poolPrice, quotePremium, realisedVol, OPEN_MAX, OPEN_MIN, type Side } from "../sdk/math.ts";
import { fetchCandles } from "../sdk/history.ts";

const { values: args } = parseArgs({
  options: { once: { type: "boolean" }, "dry-run": { type: "boolean" } },
});
const dry = args["dry-run"] ?? false;

const c = connection();
const keeper = loadKeypair();
const bot = process.env.BOT_KEYPAIR ? loadKeypair(process.env.BOT_KEYPAIR) : null;
const PRICE_ACCOUNT = new PublicKey(
  process.env.PRICE_ACCOUNT ?? floor.SOL_USD_PRICE_ACCOUNT.toBase58(),
);
const EXPIRY_HOUR = Number(env("EXPIRY_HOUR_UTC", "18"));
const MIN_LEAD_SECS = Number(env("MIN_LEAD_HOURS", "6")) * 3600;
const WEEKLY = new Set((process.env.WEEKLY_VAULTS ?? "").split(",").filter(Boolean));
const OFFSETS = env("STRIKE_OFFSETS", "-0.05,-0.025,0").split(",").map(Number);
const VOL_MULTIPLIER = Number(env("VOL_MULTIPLIER", "1.2"));

const now = () => Math.floor(Date.now() / 1000);
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

async function act(label: string, ixs: TransactionInstruction[], signer: Keypair = keeper) {
  if (dry) return log(`[dry-run] ${label}`);
  try {
    log(`${label}: ${await send(c, ixs, [signer])}`);
  } catch (e) {
    log(`${label} FAILED: ${(e as Error).message}`);
  }
}

async function readPrice(account = PRICE_ACCOUNT) {
  const a = await c.getAccountInfo(account);
  if (!a || !a.owner.equals(floor.PYTH_RECEIVER_ID)) {
    throw new Error(`${account.toBase58()} is not a Pyth price account`);
  }
  return floor.decodePriceUpdate(a.data);
}

/** Resolve with the first Pyth update at or after expiry. */
async function resolve(m: floor.Market) {
  const label = `resolve market ${m.marketId} (strike $${m.strike})`;

  // Cheap path: the on-chain account already holds exactly the qualifying update.
  const onChain = await readPrice().catch(() => null);
  if (
    onChain &&
    onChain.feedId === m.feedId &&
    onChain.prevPublishTime < m.expiryTs &&
    onChain.publishTime >= m.expiryTs
  ) {
    return act(label, [floor.resolve(m.address, PRICE_ACCOUNT)]);
  }

  const key = process.env.PYTH_API_KEY;
  if (!key) return log(`${label}: set PYTH_API_KEY to fetch the historical update`);
  const base = env("HERMES_URL", "https://hermes.pyth.network");
  const res = await fetch(
    `${base}/v2/updates/price/${m.expiryTs}?ids[]=${m.feedId}&encoding=base64&parsed=true`,
    { headers: { authorization: `Bearer ${key}` } },
  );
  if (!res.ok) return log(`${label}: Hermes HTTP ${res.status}`);
  const body = (await res.json()) as {
    binary: { data: string[] };
    parsed: { price: { publish_time: number }; metadata: { prev_publish_time: number } }[];
  };
  const p = body.parsed[0];
  if (!(p.metadata.prev_publish_time < m.expiryTs && p.price.publish_time >= m.expiryTs)) {
    return log(
      `${label}: Hermes returned a non-qualifying update ` +
        `(prev ${p.metadata.prev_publish_time}, publish ${p.price.publish_time})`,
    );
  }
  if (dry) return log(`[dry-run] ${label}`);

  const wallet = {
    publicKey: keeper.publicKey,
    payer: keeper,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) => {
      if (tx instanceof VersionedTransaction) tx.sign([keeper]);
      else (tx as Transaction).partialSign(keeper);
      return tx;
    },
    signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) =>
      Promise.all(txs.map((t) => wallet.signTransaction(t))),
  };
  const receiver = new PythSolanaReceiver({ connection: c, wallet: wallet as any });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  // Fully verified: the program rejects partially verified updates.
  await builder.addPostPriceUpdates(body.binary.data);
  await builder.addPriceConsumerInstructions(async (accountFor) => [
    { instruction: floor.resolve(m.address, accountFor("0x" + m.feedId)), signers: [] },
  ]);
  try {
    const txs = await builder.buildVersionedTransactions({ computeUnitPriceMicroLamports: 50_000 });
    const sigs = await receiver.provider.sendAll(txs, { skipPreflight: false });
    log(`${label}: ${sigs.join(", ")}`);
  } catch (e) {
    log(`${label} FAILED: ${(e as Error).message}`);
  }
}

async function finish(m: floor.Market) {
  if (!m.settled) await act(`settle market ${m.marketId}`, [floor.settleMarket(m)]);
  if (m.openPositions === 0 || env("AUTO_CLAIM", "1") === "0") return;
  for (const p of await floor.fetchPositions(c, { market: m.address })) {
    await act(`claim for ${p.owner.toBase58()}`, [
      floor.createAta(keeper.publicKey, m.usdcMint, p.owner),
      floor.claim(m, p.owner),
    ]);
  }
}

function nextExpiry(weekly: boolean): number {
  const d = new Date();
  d.setUTCHours(EXPIRY_HOUR, 0, 0, 0);
  while (d.getTime() / 1000 < now() + MIN_LEAD_SECS || (weekly && d.getUTCDay() !== 5)) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.getTime() / 1000;
}

/** Trailing 7-day realised volatility, padded and clamped to the program bounds. */
async function targetSigmaBps(): Promise<number> {
  const candles = await fetchCandles(now() - 7 * 86400, now(), 3600);
  const vol = realisedVol(candles.map((x) => x.close), 3600);
  return Math.min(30_000, Math.max(3_000, Math.round(vol * VOL_MULTIPLIER * 10_000)));
}

async function openLadder(v: floor.Vault) {
  if (v.paused || v.openMarkets > 0 || !v.authority.equals(keeper.publicKey)) return;
  if (v.epoch > 0 && now() < v.lastEpochEndTs + v.params.withdrawWindowSecs) return;

  const idle = await floor.fetchTokenBalance(c, floor.addresses.vaultUsdc(v.address));
  const budget = Math.floor((idle * v.params.lossBudgetBps) / 10_000);
  const expiry = nextExpiry(WEEKLY.has(v.address.toBase58()));

  let sigmaBps = v.params.sigmaBps;
  try {
    sigmaBps = await targetSigmaBps();
  } catch (e) {
    log(`volatility fetch failed, keeping ${sigmaBps} bps: ${(e as Error).message}`);
  }

  const spot = await readPrice();
  if (now() - spot.publishTime > 90) return log("spot price is stale, not opening markets");

  const strikes = [...new Set(OFFSETS.map((o) => Math.round(spot.price * (1 + o))))].filter((k) => {
    const p = openingProbability(spot.price, k, sigmaBps / 10_000, expiry - now());
    // Stay inside the program's range with room for price movement.
    return p > OPEN_MIN + 0.01 && p < OPEN_MAX - 0.01;
  });
  if (!strikes.length) return log("no strike in range for this expiry");
  const each = Math.floor(budget / strikes.length);
  if (each < floor.USDC) return log(`epoch budget ${usd(budget)} too small for a ladder`);

  if (sigmaBps !== v.params.sigmaBps) {
    await act(`set sigma ${sigmaBps} bps`, [floor.setSigma(keeper.publicKey, v.address, sigmaBps)]);
  }
  for (const [i, strike] of strikes.entries()) {
    await act(`create market $${strike} expiring ${utc(expiry)} with ${usd(each)}`, [
      floor.computeLimit(700_000),
      floor.createMarket(v, expiry * 100 + i, expiry, strike, each, PRICE_ACCOUNT),
    ]);
  }
}

/**
 * Optional repricing bot: buys whichever side the pool underprices versus the
 * oracle-implied probability. Its wallet must be listed in BOT_WALLETS so its
 * volume is reported separately.
 */
async function reprice(m: floor.Market, sigmaBps: number) {
  if (!bot || now() >= m.expiryTs - m.tradingCutoffSecs - 30) return;
  const spot = await readPrice();
  if (now() - spot.publishTime > 60) return;
  const t = now();
  const fair = openingProbability(spot.price, m.strike, sigmaBps / 10_000, m.expiryTs - t);
  const current = poolPrice(m, t);
  const edge = m.feeBps / 10_000 + Number(env("BOT_MIN_EDGE", "0.03"));
  const gap = fair - current;
  if (Math.abs(gap) < edge) return;
  const side: Side = gap > 0 ? "below" : "atOrAbove";
  const max = Number(env("BOT_MAX_TRADE_USDC", "5")) * floor.USDC;
  // Spend no more than would move the price to within the edge of fair value.
  let size = max;
  while (size >= 100_000) {
    const payout = quotePremium(m, side, size, m.feeBps, t);
    const worth = side === "below" ? fair : 1 - fair;
    if (payout && size < payout * (worth - Number(env("BOT_MIN_EDGE", "0.03")))) break;
    size = Math.floor(size / 2);
  }
  if (size < 100_000) return;
  const payout = quotePremium(m, side, size, m.feeBps, t)!;
  await act(
    `bot buys ${side} ${usd(size)} on market ${m.marketId}`,
    [
      floor.computeLimit(300_000),
      floor.createAta(bot.publicKey, m.usdcMint, bot.publicKey),
      floor.buy(bot.publicKey, m, side, size, Math.floor(payout * 0.99)),
    ],
    bot,
  );
}

async function tick() {
  for (const address of vaultAddresses()) {
    const v = await floor.fetchVault(c, address);
    for (let m of await floor.fetchMarkets(c, address)) {
      if (m.status === "open") {
        if (now() < m.expiryTs) {
          await reprice(m, v.params.sigmaBps);
          continue;
        }
        if (now() >= m.expiryTs + floor.VOID_GRACE_SECS) {
          await act(`void stale market ${m.marketId}`, [floor.voidStale(m.address)]);
        } else {
          await resolve(m);
        }
        // Settle and pay out in the same pass if that closed the market.
        m = await floor.fetchMarket(c, m.address);
      }
      if (m.status !== "open" && (!m.settled || m.openPositions > 0)) await finish(m);
    }
    await openLadder(await floor.fetchVault(c, address));
  }
}

log(`keeper ${keeper.publicKey.toBase58()}${dry ? " (dry run)" : ""}`);
for (;;) {
  try {
    await tick();
  } catch (e) {
    log(`tick failed: ${(e as Error).message}`);
    if (args.once) process.exitCode = 1;
  }
  if (args.once) break;
  await new Promise((r) => setTimeout(r, Number(env("POLL_SECS", "15")) * 1000));
}
