/**
 * End-to-end on a local validator: SDK, CLI and keeper against the real binary.
 *
 *   npm run build:program && npm run e2e
 *
 * Runs inside Linux or WSL (scripts/e2e.sh sets that up).
 *
 * Takes about 13 minutes because the shortest market is 10 minutes and the
 * validator clock cannot be moved. The Pyth account is synthetic, loaded at
 * genesis with publish_time = expiry, so it serves as both the opening price
 * and the first update at expiry.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve as path } from "node:path";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha256";
import * as floor from "../sdk/program.ts";
import { quotePremium } from "../sdk/math.ts";
import { connection, parseLogsFor, send } from "./e2e-util.ts";

const dir = path("data/e2e");
mkdirSync(dir, { recursive: true });
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const expiry = now() + 720;
const priceAccount = Keypair.generate().publicKey;

// --- synthetic Pyth PriceUpdateV2 ---
const data = Buffer.alloc(134);
Buffer.from(sha256("account:PriceUpdateV2").slice(0, 8)).copy(data, 0);
data[40] = 1; // fully verified
Buffer.from(floor.SOL_USD_FEED_ID, "hex").copy(data, 41);
data.writeBigInt64LE(200n * 100_000_000n, 73);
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

const bin = `${homedir()}/.local/share/solana/install/active_release/bin`;
const validator = spawn(
  `${bin}/solana-test-validator`,
  [
    "--reset",
    "--quiet",
    "--ledger", `${homedir()}/floor-ledger`,
    "--bpf-program", floor.PROGRAM_ID.toBase58(), `${homedir()}/floor-target/deploy/floor.so`,
    "--account", priceAccount.toBase58(), `${dir}/price.json`,
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);

const stop = () => validator.kill("SIGINT");

async function main() {
  const c = connection("http://127.0.0.1:8899");
  for (let i = 0; ; i++) {
    try {
      if ((await c.getSlot()) > 1) break;
    } catch {
      if (i > 120) throw new Error("validator did not start");
    }
    await sleep(1000);
  }

  const admin = Keypair.generate();
  const hedger = Keypair.generate();
  const adminFile = `${dir}/admin-keypair.json`;
  const hedgerFile = `${dir}/hedger-keypair.json`;
  writeFileSync(adminFile, JSON.stringify([...admin.secretKey]));
  writeFileSync(hedgerFile, JSON.stringify([...hedger.secretKey]));
  for (const k of [admin, hedger]) {
    const sig = await c.requestAirdrop(k.publicKey, 100 * LAMPORTS_PER_SOL);
    await c.confirmTransaction(sig, "confirmed");
  }
  const mint = await createMint(c, admin, admin.publicKey, null, 6);
  for (const [k, amount] of [[admin, 10_000], [hedger, 100]] as const) {
    const a = await getOrCreateAssociatedTokenAccount(c, admin, mint, k.publicKey);
    await mintTo(c, admin, mint, a.address, admin, amount * floor.USDC);
  }
  const balance = (owner: PublicKey) => floor.fetchTokenBalance(c, floor.ata(mint, owner));

  const vaultKey = floor.addresses.vault(admin.publicKey, 1);
  const baseEnv = {
    ...process.env,
    RPC_URL: "http://127.0.0.1:8899",
    VAULTS: vaultKey.toBase58(),
    PRICE_ACCOUNT: priceAccount.toBase58(),
    PYTH_API_KEY: "",
    BOT_KEYPAIR: "",
  };
  const run = (script: string, args: string[], keypair: string) => {
    const out = execFileSync(process.execPath, ["--import", "tsx", script, ...args], {
      env: { ...baseEnv, KEYPAIR: keypair },
      encoding: "utf8",
    });
    console.log(`$ ${script} ${args.join(" ")}\n${out}`);
    return out;
  };
  const cli = (args: string[], keypair = hedgerFile) => run("cli/index.ts", args, keypair);

  cli(
    ["admin", "init-vault", "--mint", mint.toBase58(), "--cap", "20000", "--position-cap", "500", "--cutoff-secs", "60"],
    adminFile,
  );
  cli(["lp", "deposit", "--amount", "5000"], adminFile);
  // Fail within seconds, not after the expiry wait, if the keeper cannot start.
  assert.doesNotMatch(run("keeper/index.ts", ["--once", "--dry-run"], adminFile), /tick failed/);
  const vault = await floor.fetchVault(c, vaultKey);
  assert.equal(vault.params.sigmaBps, 8000);
  assert.equal(vault.params.depositCap, 20_000 * floor.USDC);

  await send(
    c,
    [floor.computeLimit(700_000), floor.createMarket(vault, 1, expiry, 201, 400 * floor.USDC, priceAccount)],
    [admin],
  );
  let market = await floor.fetchMarket(c, floor.addresses.market(vaultKey, 1));
  assert.equal(market.strike, 201);

  // The client quote must match what the program actually delivers.
  const premium = 20 * floor.USDC;
  const quoted = quotePremium(market, "below", premium, market.feeBps, now())!;
  const sig = await send(
    c,
    [floor.computeLimit(300_000), floor.buy(hedger.publicKey, market, "below", premium, Math.floor(quoted * 0.99))],
    [hedger],
  );
  const [event] = await parseLogsFor(c, sig);
  const drift = Math.abs(event.payout - quoted) / event.payout;
  console.log(`quoted ${quoted}, received ${event.payout}, drift ${(drift * 100).toFixed(4)}%`);
  assert.ok(drift < 0.002, "client quote drifted from the program");

  cli(["markets"]);
  cli(["quote", "--market", "1", "--payout", "10"]);
  cli(["buy", "--market", "1", "--payout", "10"]);
  cli(["buy", "--market", "1", "--payout", "10", "--yes"]);
  cli(["positions"]);
  cli(["lp", "status"], adminFile);
  market = await floor.fetchMarket(c, market.address);
  const [position] = await floor.fetchPositions(c, { owner: hedger.publicKey });
  assert.equal(position.payoutBelow, market.soldBelow);
  const afterBuying = await balance(hedger.publicKey);

  const wait = expiry - now() + 15;
  console.log(`waiting ${wait}s for expiry...`);
  await sleep(wait * 1000);

  const keeperOut = run("keeper/index.ts", ["--once"], adminFile);
  assert.match(keeperOut, /resolve market 1/);
  market = await floor.fetchMarket(c, market.address);
  assert.equal(market.status, "resolvedBelow");
  assert.equal(market.settled, true);
  assert.equal(market.openPositions, 0);
  assert.equal(
    (await balance(hedger.publicKey)) - afterBuying,
    position.payoutBelow,
    "auto-claim paid the exact fixed payout",
  );

  cli(["lp", "withdraw", "--shares", "all"], adminFile);
  console.log("E2E PASSED");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    stop();
    process.exit(process.exitCode ?? 0);
  });
