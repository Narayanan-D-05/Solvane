/** Node-only helpers shared by the CLI, keeper, indexer and scripts. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Connection,
  Keypair,
  PublicKey,
  Signer,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { addresses, fetchVault } from "./program.ts";

/**
 * Where `.env` and `.env.demo` live: FLOOR_HOME, else the folder these tools are
 * installed in. Never the current directory, so another project's `.env` cannot
 * redirect transactions or supply a key.
 */
const ROOT = process.env.FLOOR_HOME
  ? pathToFileURL(`${resolve(process.env.FLOOR_HOME)}/`)
  : new URL("../", import.meta.url);

try {
  process.loadEnvFile(fileURLToPath(new URL(".env", ROOT)));
} catch {
  // .env is optional
}

/**
 * FLOOR_DEMO=1 points the tools at the chain started by `npm run demo`. Read on
 * every connection, so a restarted demo is picked up by a running server.
 */
let demoWallet: string | undefined;
function useDemo() {
  if (process.env.FLOOR_DEMO !== "1") return;
  let text: string;
  try {
    text = readFileSync(new URL(".env.demo", ROOT), "utf8");
  } catch {
    throw new Error(
      "no demo chain found: run `npm run demo` in the Solvane folder, and if these tools were " +
        "installed elsewhere set FLOOR_HOME to that folder",
    );
  }
  const demo = Object.fromEntries(
    [...text.matchAll(/^(\w+)=(.*)$/gm)].map((m) => [m[1], m[2].trim()]),
  );
  process.env.RPC_URL = demo.VITE_RPC_URL;
  process.env.VAULTS = demo.VITE_VAULTS;
  process.env.PRICE_ACCOUNT = demo.VITE_PRICE_ACCOUNT;
  demoWallet = demo.VITE_DEV_WALLET;
}

export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`set ${name} (see .env.example)`);
  return v;
}

export function connection() {
  useDemo();
  return new Connection(env("RPC_URL", "http://127.0.0.1:8899"), "confirmed");
}

export function loadKeypair(explicit?: string): Keypair {
  if (!explicit && demoWallet) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(demoWallet)));
  }
  const path = explicit ?? env("KEYPAIR", "~/.config/solana/id.json");
  const file = path.replace(/^~/, homedir());
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
}

/** Vault addresses from VAULTS (comma separated), or one derived from authority + id. */
export function vaultAddresses(): PublicKey[] {
  const list = process.env.VAULTS?.split(",").map((v) => v.trim()).filter(Boolean) ?? [];
  if (list.length) return list.map((v) => new PublicKey(v));
  const authority = process.env.VAULT_AUTHORITY
    ? new PublicKey(process.env.VAULT_AUTHORITY)
    : loadKeypair().publicKey;
  return [addresses.vault(authority, Number(env("VAULT_ID", "1")))];
}

export const defaultVault = (c: Connection) => fetchVault(c, vaultAddresses()[0]);

export function send(
  c: Connection,
  instructions: TransactionInstruction[],
  signers: Signer[],
): Promise<string> {
  return sendAndConfirmTransaction(c, new Transaction().add(...instructions), signers, {
    commitment: "confirmed",
  });
}

export const usd = (base: number) =>
  `$${(base / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const utc = (ts: number) => new Date(ts * 1000).toISOString().replace(".000Z", "Z");
