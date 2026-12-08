/** Solvane command line: quote, buy, positions, claim, underwrite, administer. */
import { parseArgs } from "node:util";
import { PublicKey } from "@solana/web3.js";
import * as floor from "../sdk/program.ts";
import { connection, env, loadKeypair, send, usd, utc, vaultAddresses } from "../sdk/node.ts";
import { premiumForPayout, price, quotePremium, type Side } from "../sdk/math.ts";

const HELP = `floor <command>

  markets                                   open markets and current prices
  quote  --market <id> (--payout <usdc> | --premium <usdc>) [--side yes|no]
  buy    --market <id> (--payout <usdc> | --premium <usdc>) [--side yes|no] [--slippage 1] --yes
  positions [--owner <pubkey>]
  claim  --market <id>
  lp status
  lp deposit  --amount <usdc>
  lp withdraw --shares <n|all>
  backtest                                  (npm run backtest -- --help)
  admin init-vault --mint <pubkey> [--id 1 --budget-bps 1000 --cap 3000 --position-cap 100]
  admin pause | admin unpause

Options: --vault <address> (default: VAULTS, or derived from KEYPAIR and VAULT_ID)
         --side yes|no     yes (default) pays below the strike, no at or above it
         --demo            use the local chain started by "npm run demo"`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    market: { type: "string" },
    side: { type: "string", default: "yes" },
    payout: { type: "string" },
    premium: { type: "string" },
    slippage: { type: "string", default: "1" },
    amount: { type: "string" },
    shares: { type: "string" },
    owner: { type: "string" },
    vault: { type: "string" },
    mint: { type: "string" },
    id: { type: "string", default: "1" },
    "budget-bps": { type: "string", default: "1000" },
    cap: { type: "string", default: "3000" },
    "position-cap": { type: "string", default: "100" },
    "fee-bps": { type: "string", default: "100" },
    "sigma-bps": { type: "string", default: "8000" },
    "cutoff-secs": { type: "string", default: "600" },
    "window-secs": { type: "string", default: "3600" },
    yes: { type: "boolean" },
    help: { type: "boolean" },
  },
});

const c = connection();
const now = () => Math.floor(Date.now() / 1000);
const need = (v: string | undefined, flag: string) => {
  if (v === undefined) throw new Error(`missing --${flag}`);
  return v;
};
/** Decimal USDC to base units. */
const units = (v: string) => {
  const n = Math.round(Number(v) * floor.USDC);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid amount: ${v}`);
  return n;
};
const vaultAddress = () => (o.vault ? new PublicKey(o.vault) : vaultAddresses()[0]);
const loadMarket = () =>
  floor.fetchMarket(
    c,
    floor.addresses.market(vaultAddress(), Number(need(o.market, "market"))),
  );

function chosenSide(): Side {
  if (o.side !== "yes" && o.side !== "no") throw new Error("--side must be yes or no");
  return o.side === "yes" ? "below" : "atOrAbove";
}

async function quote(m: floor.Market) {
  const side = chosenSide();
  if (m.status !== "open") throw new Error("market is not open");
  if (now() >= m.expiryTs - m.tradingCutoffSecs) throw new Error("trading is closed");
  let premium: number;
  let payout: number;
  if (o.payout) {
    const wanted = units(o.payout);
    const cost = premiumForPayout(m, side, wanted, m.feeBps, now());
    if (cost === null) throw new Error("the pool cannot supply that payout");
    premium = cost;
  } else premium = units(need(o.premium, "premium (or --payout)"));
  const got = quotePremium(m, side, premium, m.feeBps, now());
  if (got === null) throw new Error("trade too large for this pool");
  payout = got;
  const solUsd = await c
    .getAccountInfo(new PublicKey(env("PRICE_ACCOUNT", floor.SOL_USD_PRICE_ACCOUNT.toBase58())))
    .then((a) => (a ? floor.decodePriceUpdate(a.data).price : null));
  return {
    market: m.marketId,
    condition: `SOL ${side === "below" ? "below" : "at or above"} $${m.strike} at ${utc(m.expiryTs)}`,
    premium: usd(premium),
    maxLoss: usd(premium),
    payout: usd(payout),
    pricePerDollar: (premium / payout).toFixed(4),
    netIfPaid: usd(payout - premium),
    spot: solUsd ? `$${solUsd.toFixed(2)}` : "unavailable",
    note: "Fixed payout, not a price guarantee. Pays nothing unless the condition holds at expiry.",
    raw: { premium, payout },
  };
}

async function main() {
  const [command, sub] = positionals;
  if (o.help || !command) return console.log(HELP);

  switch (command) {
    case "markets": {
      const markets = await floor.fetchMarkets(c, vaultAddress());
      console.table(
        markets.map((m) => ({
          id: m.marketId,
          condition: `SOL < $${m.strike}`,
          expiry: utc(m.expiryTs),
          status: m.status,
          pricePerDollar:
            m.status === "open" && now() < m.expiryTs ? price(m, now()).toFixed(3) : "-",
          collected: usd(m.collected),
        })),
      );
      return;
    }
    case "quote": {
      const { raw, ...q } = await quote(await loadMarket());
      console.log(JSON.stringify({ ...q, ...raw }, null, 2));
      return;
    }
    case "buy": {
      const m = await loadMarket();
      const { raw, ...q } = await quote(m);
      console.table(q);
      if (!o.yes) return console.log("Nothing sent. Re-run with --yes to buy.");
      const owner = loadKeypair();
      const min = Math.floor(raw.payout * (1 - Number(o.slippage) / 100));
      const sig = await send(
        c,
        [floor.computeLimit(300_000), floor.buy(owner.publicKey, m, chosenSide(), raw.premium, min)],
        [owner],
      );
      console.log(`bought: ${sig}`);
      return;
    }
    case "positions": {
      const owner = o.owner ? new PublicKey(o.owner) : loadKeypair().publicKey;
      const positions = await floor.fetchPositions(c, { owner });
      const rows = [];
      for (const p of positions) {
        const m = await floor.fetchMarket(c, p.market);
        rows.push({
          vault: m.vault.toBase58().slice(0, 8),
          market: m.marketId,
          condition: `SOL < $${m.strike}`,
          expiry: utc(m.expiryTs),
          status: m.status,
          paid: usd(p.paid),
          payoutIfBelow: usd(p.payoutBelow),
          payoutIfAbove: usd(p.payoutAbove),
        });
      }
      if (!rows.length) return console.log("no open positions");
      console.table(rows);
      return;
    }
    case "claim": {
      const m = await loadMarket();
      const owner = loadKeypair();
      const sig = await send(
        c,
        [floor.createAta(owner.publicKey, m.usdcMint, owner.publicKey), floor.claim(m, owner.publicKey)],
        [owner],
      );
      console.log(`claimed: ${sig}`);
      return;
    }
    case "lp": {
      const v = await floor.fetchVault(c, vaultAddress());
      if (sub === "status") {
        const idle = await floor.fetchTokenBalance(c, floor.addresses.vaultUsdc(v.address));
        const budget = Math.floor((v.epochStartNav * v.params.lossBudgetBps) / 10_000);
        let mine = 0;
        try {
          const a = await c.getAccountInfo(floor.addresses.lp(v.address, loadKeypair().publicKey));
          if (a) mine = floor.decodeLpShares(a.data);
        } catch {
          // no keypair configured: show vault figures only
        }
        console.table({
          vault: v.address.toBase58(),
          idle: usd(idle),
          deployed: usd(v.deployed),
          openMarkets: v.openMarkets,
          epoch: v.epoch,
          lossBudget: `${v.params.lossBudgetBps / 100}% = ${usd(budget)}`,
          budgetUsed: usd(v.epochAllocated),
          lifetimeFees: usd(v.totalFees),
          lifetimeReturnVsAllocated: usd(v.totalReturned - (v.totalAllocated - v.deployed)),
          yourShares: mine,
          yourValue:
            v.openMarkets === 0 ? usd((mine * (idle + 1000)) / (v.totalShares + 1000)) : "marked after settlement",
          paused: v.paused,
        });
        return;
      }
      const owner = loadKeypair();
      let ix;
      if (sub === "deposit") ix = floor.deposit(owner.publicKey, v, units(need(o.amount, "amount")));
      else if (sub === "withdraw") {
        let shares = Number(o.shares);
        if (o.shares === "all") {
          const a = await c.getAccountInfo(floor.addresses.lp(v.address, owner.publicKey));
          shares = a ? floor.decodeLpShares(a.data) : 0;
        }
        if (!Number.isSafeInteger(shares) || shares <= 0) throw new Error("missing or invalid --shares");
        ix = floor.withdraw(owner.publicKey, v, shares);
      } else return console.log(HELP);
      const sig = await send(
        c,
        [floor.createAta(owner.publicKey, v.usdcMint, owner.publicKey), ix],
        [owner],
      );
      console.log(`${sub}: ${sig}`);
      return;
    }
    case "admin": {
      const admin = loadKeypair();
      if (sub === "init-vault") {
        const id = Number(o.id);
        const mint = new PublicKey(need(o.mint, "mint"));
        const ix = floor.initVault(admin.publicKey, id, mint, {
          feedId: env("FEED_ID", floor.SOL_USD_FEED_ID),
          lossBudgetBps: Number(o["budget-bps"]),
          feeBps: Number(o["fee-bps"]),
          maxConfBps: 100,
          sigmaBps: Number(o["sigma-bps"]),
          depositCap: units(o.cap!),
          positionCap: units(o["position-cap"]!),
          tradingCutoffSecs: Number(o["cutoff-secs"]),
          withdrawWindowSecs: Number(o["window-secs"]),
        });
        console.log(`init-vault: ${await send(c, [ix], [admin])}`);
        console.log(`vault: ${floor.addresses.vault(admin.publicKey, id).toBase58()}`);
        return;
      }
      if (sub === "pause" || sub === "unpause") {
        const ix = floor.setPaused(admin.publicKey, vaultAddress(), sub === "pause");
        console.log(`${sub}: ${await send(c, [ix], [admin])}`);
        return;
      }
      return console.log(HELP);
    }
    case "backtest":
      await import("../backtest/index.ts");
      return;
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
