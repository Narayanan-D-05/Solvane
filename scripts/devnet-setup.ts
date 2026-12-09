/**
 * One-off devnet setup: a test USDC mint, a vault funded with it, and a ladder of
 * markets with one expiry per day for the next week (no keeper needed to show them).
 *
 *   npx tsx scripts/devnet-setup.ts            # create mint + vault + markets
 *   MINT=<address> npx tsx scripts/devnet-setup.ts   # reuse an existing mint
 *
 * Uses KEYPAIR (keys/wallet.json) as mint authority and vault authority.
 * Prints the addresses to put in .env and in Vercel (VITE_VAULTS).
 */
import { PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import * as floor from "../sdk/program.ts";
import { loadKeypair, send, usd, utc } from "../sdk/node.ts";
import { Connection } from "@solana/web3.js";
import { openingProbability, OPEN_MAX, OPEN_MIN } from "../sdk/math.ts";

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const c = new Connection(RPC, "confirmed");
const admin = loadKeypair(process.env.KEYPAIR || "keys/wallet.json");
const VAULT_ID = Number(process.env.VAULT_ID || 1);
const DEPOSIT = 20_000;
const SIGMA_BPS = 7000;
const OFFSETS = [-0.08, -0.04, 0];
const EXPIRY_HOUR = 18;
const now = () => Math.floor(Date.now() / 1000);

let mint: PublicKey;
if (process.env.MINT) mint = new PublicKey(process.env.MINT);
else {
  mint = await createMint(c, admin, admin.publicKey, null, 6);
  console.log(`test USDC mint: ${mint.toBase58()}`);
}
const ata = await getOrCreateAssociatedTokenAccount(c, admin, mint, admin.publicKey);

const vaultKey = floor.addresses.vault(admin.publicKey, VAULT_ID);
if (!(await c.getAccountInfo(vaultKey))) {
  await mintTo(c, admin, mint, ata.address, admin, DEPOSIT * floor.USDC);
  await send(
    c,
    [
      floor.initVault(admin.publicKey, VAULT_ID, mint, {
        feedId: floor.SOL_USD_FEED_ID,
        lossBudgetBps: 1000,
        feeBps: 100,
        maxConfBps: 100,
        sigmaBps: SIGMA_BPS,
        depositCap: 100_000 * floor.USDC,
        positionCap: 1_000 * floor.USDC,
        tradingCutoffSecs: 300,
        withdrawWindowSecs: 3600,
      }),
    ],
    [admin],
  );
  const v = await floor.fetchVault(c, vaultKey);
  await send(c, [floor.deposit(admin.publicKey, v, DEPOSIT * floor.USDC)], [admin]);
  console.log(`vault: ${vaultKey.toBase58()} funded with ${usd(DEPOSIT * floor.USDC)}`);
}

let v = await floor.fetchVault(c, vaultKey);
if (v.openMarkets > 0) {
  console.log(`vault already has ${v.openMarkets} open markets; not opening more`);
} else {
  const spot = floor.decodePriceUpdate((await c.getAccountInfo(floor.SOL_USD_PRICE_ACCOUNT))!.data as Buffer);
  const day = new Date();
  day.setUTCHours(EXPIRY_HOUR, 0, 0, 0);
  const expiries: number[] = [];
  for (let d = 0; d < 9; d++) {
    const t = Math.floor(day.getTime() / 1000) + d * 86_400;
    if (t - now() >= 6 * 3600 && t - now() <= 8 * 86_400 - 3600) expiries.push(t);
  }
  const plan: [number, number][] = [];
  for (const expiry of expiries) {
    for (const k of new Set(OFFSETS.map((o) => Math.round(spot.price * (1 + o) * 100) / 100))) {
      const p = openingProbability(spot.price, k, SIGMA_BPS / 10_000, expiry - now());
      if (p > OPEN_MIN + 0.01 && p < OPEN_MAX - 0.01) plan.push([expiry, k]);
    }
  }
  const idle = await floor.fetchTokenBalance(c, floor.addresses.vaultUsdc(vaultKey));
  const each = Math.floor((idle * v.params.lossBudgetBps) / 10_000 / plan.length);
  console.log(`spot $${spot.price.toFixed(2)}; opening ${plan.length} markets with ${usd(each)} each`);
  for (const [i, [expiry, strike]] of plan.entries()) {
    v = await floor.fetchVault(c, vaultKey);
    const sig = await send(
      c,
      [floor.computeLimit(700_000), floor.createMarket(v, expiry * 100 + i, expiry, strike, each, floor.SOL_USD_PRICE_ACCOUNT)],
      [admin],
    );
    console.log(`  below $${strike} by ${utc(expiry)}: ${sig.slice(0, 16)}…`);
  }
}

console.log(`\nMINT=${mint.toBase58()}\nVITE_VAULTS=${vaultKey.toBase58()}`);
