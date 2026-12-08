/**
 * Builds public traction numbers from chain history. Wallets in BOT_WALLETS and
 * TEAM_WALLETS (plus vault authorities) are reported separately from external.
 *
 *   npm run index [-- --watch]
 */
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import * as floor from "../sdk/program.ts";
import { connection, vaultAddresses } from "../sdk/node.ts";

const OUT = process.env.STATS_OUT ?? "web/public/stats.json";
const CACHE = "data/trades.json";
const c = connection();

interface Trade {
  signature: string;
  ts: number;
  vault: string;
  owner: string;
  side: string;
  paid: number;
  fee: number;
  payout: number;
}

const list = (name: string) =>
  (process.env[name] ?? "").split(",").map((v) => v.trim()).filter(Boolean);

async function newSignatures(until?: string) {
  const out: { signature: string; blockTime: number }[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await c.getSignaturesForAddress(floor.PROGRAM_ID, { before, until, limit: 1000 });
    for (const s of page) if (!s.err) out.push({ signature: s.signature, blockTime: s.blockTime ?? 0 });
    if (page.length < 1000) return out.reverse();
    before = page.at(-1)!.signature;
  }
}

async function run() {
  const cache: { head?: string; trades: Trade[] } = existsSync(CACHE)
    ? JSON.parse(readFileSync(CACHE, "utf8"))
    : { trades: [] };

  const markets = new Map<string, floor.Market>();
  const vaults: floor.Vault[] = [];
  for (const address of vaultAddresses()) {
    vaults.push(await floor.fetchVault(c, address));
    for (const m of await floor.fetchMarkets(c, address)) markets.set(m.address.toBase58(), m);
  }

  for (const s of await newSignatures(cache.head)) {
    const tx = await c.getTransaction(s.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    // Stop rather than skip: a gap would silently under-report.
    if (!tx) throw new Error(`transaction ${s.signature} not available yet`);
    for (const e of floor.parseBought(tx.meta?.logMessages ?? [])) {
      const market = markets.get(e.market.toBase58());
      if (!market) continue;
      cache.trades.push({
        signature: s.signature,
        ts: s.blockTime,
        vault: market.vault.toBase58(),
        owner: e.owner.toBase58(),
        side: e.side,
        paid: e.paid,
        fee: e.fee,
        payout: e.payout,
      });
    }
    cache.head = s.signature;
  }

  const bots = new Set(list("BOT_WALLETS"));
  const team = new Set([...list("TEAM_WALLETS"), ...vaults.map((v) => v.authority.toBase58())]);
  const group = (trades: Trade[]) => ({
    wallets: new Set(trades.map((t) => t.owner)).size,
    trades: trades.length,
    covers: trades.filter((t) => t.side === "below").length,
    volume: trades.reduce((a, t) => a + t.paid, 0),
    fees: trades.reduce((a, t) => a + t.fee, 0),
  });
  const all = [...markets.values()];
  const stats = {
    updatedAt: Math.floor(Date.now() / 1000),
    programId: floor.PROGRAM_ID.toBase58(),
    external: group(cache.trades.filter((t) => !bots.has(t.owner) && !team.has(t.owner))),
    bot: group(cache.trades.filter((t) => bots.has(t.owner))),
    team: group(cache.trades.filter((t) => team.has(t.owner) && !bots.has(t.owner))),
    markets: {
      total: all.length,
      open: all.filter((m) => m.status === "open").length,
      resolved: all.filter((m) => m.status.startsWith("resolved")).length,
      voided: all.filter((m) => m.status === "void").length,
    },
    recent: cache.trades.slice(-20).reverse(),
  };

  mkdirSync("data", { recursive: true });
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(CACHE, JSON.stringify(cache));
  writeFileSync(OUT, JSON.stringify(stats, null, 2));
  console.log(
    `external: ${stats.external.wallets} wallets, ${stats.external.trades} trades; ` +
      `bot: ${stats.bot.trades}; team: ${stats.team.trades}`,
  );
}

for (;;) {
  try {
    await run();
  } catch (e) {
    console.error((e as Error).message);
    if (!process.argv.includes("--watch")) process.exitCode = 1;
  }
  if (!process.argv.includes("--watch")) break;
  await new Promise((r) => setTimeout(r, 60_000));
}
