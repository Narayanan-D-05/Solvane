/**
 * Local demo chain for testing the web app by hand. Runs in Linux/WSL:
 *
 *   npm run demo        (leave running)
 *   npm run web:demo    (in a second terminal)
 *
 * Creates a vault and five markets expiring in DEMO_MINUTES (default 12) around
 * the live SOL price, funds a throwaway wallet, then runs a trading bot, the
 * keeper and the indexer. Auto-claim is off so the claim can be done in the app.
 */
import { execFile, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve as path } from "node:path";
import { promisify } from "node:util";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha256";
import { fetchCandles } from "../sdk/history.ts";
import { openingProbability, price, type Side } from "../sdk/math.ts";
import * as floor from "../sdk/program.ts";
import { connection, send } from "./e2e-util.ts";

// 8899 (the default) falls in a Windows reserved port range on some machines.
const PORT = Number(process.env.DEMO_RPC_PORT ?? 5399);
const RPC = `http://127.0.0.1:${PORT}`;
const MINUTES = Math.max(11, Number(process.env.DEMO_MINUTES ?? 12));
const SIGMA = 0.8;
const BOT_INTERVAL_MS = 7_000;
/** The Windows or host checkout, where the web app runs. */
const project = process.env.PROJECT_DIR ?? process.cwd();

const dir = path("data/demo");
mkdirSync(dir, { recursive: true });
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
const cents = (v: number) => Math.round(v * 100) / 100;

/** Today's SOL price makes the reference chart line up; any figure works offline. */
async function livePrice(): Promise<number> {
  try {
    const candles = await fetchCandles(now() - 3600, now(), 300);
    return cents(candles.at(-1)!.close);
  } catch {
    return 200;
  }
}

const spot = await livePrice();
/** Highest first. */
const strikes = [0.004, 0.002, 0, -0.002, -0.004].map((o) => cents(spot * (1 + o)));
const expiry = now() + MINUTES * 60;
const priceAccount = Keypair.generate().publicKey;

// Synthetic Pyth account: SOL at the price above, publish_time = expiry.
const data = Buffer.alloc(134);
Buffer.from(sha256("account:PriceUpdateV2").slice(0, 8)).copy(data, 0);
data[40] = 1;
Buffer.from(floor.SOL_USD_FEED_ID, "hex").copy(data, 41);
data.writeBigInt64LE(BigInt(Math.round(spot * 1e8)), 73);
data.writeBigUInt64LE(5_000_000n, 81);
data.writeInt32LE(-8, 89);
data.writeBigInt64LE(BigInt(expiry), 93);
data.writeBigInt64LE(BigInt(expiry - 1), 101);
writeFileSync(
  `${dir}/price.json`,
  JSON.stringify({
    pubkey: priceAccount.toBase58(),
    account: {
      lamports: 10_000_000,
      data: [data.toString("base64"), "base64"],
      owner: floor.PYTH_RECEIVER_ID.toBase58(),
      executable: false,
      rentEpoch: 0,
    },
  }),
);

const validator = spawn(
  `${homedir()}/.local/share/solana/install/active_release/bin/solana-test-validator`,
  [
    "--reset",
    "--quiet",
    "--rpc-port", String(PORT),
    // The default keeps only a few minutes of history, which the price charts need.
    "--limit-ledger-size", "200000000",
    "--ledger", `${homedir()}/floor-demo-ledger`,
    "--bpf-program", floor.PROGRAM_ID.toBase58(), `${homedir()}/floor-target/deploy/floor.so`,
    "--account", priceAccount.toBase58(), `${dir}/price.json`,
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);
const stop = () => {
  validator.kill("SIGINT");
  process.exit(process.exitCode ?? 0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
validator.on("exit", (code) => {
  console.error(`validator exited (${code})`);
  process.exit(1);
});

async function main() {
  const c = connection(RPC);
  for (let i = 0; ; i++) {
    try {
      if ((await c.getSlot()) > 1) break;
    } catch {
      if (i > 120) throw new Error("validator did not start");
    }
    await sleep(1000);
  }
  console.log("validator up, setting up the vault and markets...");

  const admin = Keypair.generate();
  const user = Keypair.generate();
  const bot = Keypair.generate();
  const adminFile = `${dir}/admin-keypair.json`;
  writeFileSync(adminFile, JSON.stringify([...admin.secretKey]));
  for (const k of [admin, user, bot]) {
    const sig = await c.requestAirdrop(k.publicKey, 100 * LAMPORTS_PER_SOL);
    await c.confirmTransaction(sig, "confirmed");
  }
  const mint = await createMint(c, admin, admin.publicKey, null, 6);
  for (const [k, amount] of [[admin, 19_000], [user, 1_500], [bot, 5_000]] as const) {
    const a = await getOrCreateAssociatedTokenAccount(c, admin, mint, k.publicKey);
    await mintTo(c, admin, mint, a.address, admin, amount * floor.USDC);
  }

  const vaultKey = floor.addresses.vault(admin.publicKey, 1);
  await send(
    c,
    [
      floor.initVault(admin.publicKey, 1, mint, {
        feedId: floor.SOL_USD_FEED_ID,
        lossBudgetBps: 1000,
        feeBps: 100,
        maxConfBps: 100,
        sigmaBps: SIGMA * 10_000,
        depositCap: 30_000 * floor.USDC,
        positionCap: 1_000 * floor.USDC,
        tradingCutoffSecs: 60,
        withdrawWindowSecs: 3600,
      }),
    ],
    [admin],
  );
  let vault = await floor.fetchVault(c, vaultKey);
  await send(c, [floor.deposit(admin.publicKey, vault, 19_000 * floor.USDC)], [admin]);
  // The test wallet underwrites too, so withdrawal can be tried in the app.
  await send(c, [floor.deposit(user.publicKey, vault, 1_000 * floor.USDC)], [user]);
  vault = await floor.fetchVault(c, vaultKey);
  for (const [i, strike] of strikes.entries()) {
    await send(
      c,
      [
        floor.computeLimit(700_000),
        floor.createMarket(vault, i + 1, expiry, strike, 390 * floor.USDC, priceAccount),
      ],
      [admin],
    );
  }

  /** Buy a little of whichever side is cheap against the model, else either side. */
  async function botTrade(index: number) {
    const m = await floor.fetchMarket(c, floor.addresses.market(vaultKey, index + 1));
    const t = now();
    if (m.status !== "open" || t >= m.expiryTs - m.tradingCutoffSecs - 5) return;
    const gap = price(m, t) - openingProbability(spot, m.strike, SIGMA, m.expiryTs - t);
    const below = Math.abs(gap) > 0.07 ? gap < 0 : Math.random() < 0.5;
    const side: Side = below ? "below" : "atOrAbove";
    const size = Math.round((2 + Math.random() * 14) * floor.USDC);
    try {
      await send(c, [floor.computeLimit(300_000), floor.buy(bot.publicKey, m, side, size, 0)], [bot]);
    } catch {
      // The pool refused (price limit, or trading just closed): skip this one.
    }
  }

  console.log("seeding some trading history...");
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < strikes.length; i++) await botTrade(i);
    await sleep(2000);
  }

  const env = {
    RPC_URL: RPC,
    VAULTS: vaultKey.toBase58(),
    PRICE_ACCOUNT: priceAccount.toBase58(),
  };
  writeFileSync(
    `${project}/.env.demo`,
    [
      "# Written by scripts/demo.ts for the local chain. Throwaway keys only.",
      `VITE_RPC_URL=${RPC}`,
      "VITE_CLUSTER=localnet",
      "VITE_DEMO=1",
      `VITE_VAULTS=${env.VAULTS}`,
      `VITE_PRICE_ACCOUNT=${env.PRICE_ACCOUNT}`,
      `VITE_DEV_WALLET=${JSON.stringify([...user.secretKey])}`,
      "",
    ].join("\n"),
  );

  console.log(`
DEMO CHAIN READY
  Markets expire ${new Date(expiry * 1000).toLocaleTimeString("en-GB", { timeZone: "UTC" })} UTC (${Math.round((expiry - now()) / 60)} minutes from now).
  SOL will end at $${spot}: "Yes" wins on the $${strikes[0]} and $${strikes[1]} markets, "No" wins on the others.
  Now run in a second terminal:  npm run web:demo
  Keep this terminal open. Ctrl+C stops the chain.
`);

  void (async () => {
    for (;;) {
      await botTrade(Math.floor(Math.random() * strikes.length)).catch(() => {});
      await sleep(BOT_INTERVAL_MS);
    }
  })();

  const childEnv = {
    ...process.env,
    ...env,
    KEYPAIR: adminFile,
    AUTO_CLAIM: "0",
    PYTH_API_KEY: "",
    BOT_KEYPAIR: "",
    BOT_WALLETS: bot.publicKey.toBase58(),
    STATS_OUT: `${project}/web/public/stats.json`,
  };
  for (;;) {
    for (const script of ["keeper/index.ts", "indexer/index.ts"]) {
      const args = script.startsWith("keeper") ? ["--once"] : [];
      try {
        const { stdout } = await run(process.execPath, ["--import", "tsx", script, ...args], {
          env: childEnv,
        });
        // The keeper's banner is noise; show only what it did.
        const lines = stdout.split("\n").filter((l) => /resolve|settle|claim|FAILED|failed/.test(l));
        if (lines.length) console.log(lines.join("\n"));
      } catch (e) {
        console.error((e as { stderr?: string }).stderr || (e as Error).message);
      }
    }
    await sleep(15_000);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
  stop();
});
