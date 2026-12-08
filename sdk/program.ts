/** Accounts, PDAs and instructions for the Solvane program. Browser and Node safe. */
import { sha256 } from "@noble/hashes/sha256";
import {
  AccountMeta,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Buffer } from "buffer";
import bs58 from "bs58";
import type { Pool, Side } from "./math.ts";

export const PROGRAM_ID = new PublicKey("4M8pxdvdBuCFUhig7vmLSC28Nf4PHXuxoUWR9WtvhKBU");
export const PYTH_RECEIVER_ID = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const SOL_USD_FEED_ID = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
/** Pyth-sponsored SOL/USD price account (shard 0), same address on mainnet and devnet. */
export const SOL_USD_PRICE_ACCOUNT = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
export const USDC_MAINNET = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export const USDC = 1_000_000;
export const PRICE_SCALE = 1e8;
export const VOID_GRACE_SECS = 86_400;

export type Status = "open" | "resolvedBelow" | "resolvedAtOrAbove" | "void";
const STATUSES: Status[] = ["open", "resolvedBelow", "resolvedAtOrAbove", "void"];

// ---------------------------------------------------------------- encoding

const disc = (preimage: string) => Buffer.from(sha256(preimage).slice(0, 8));

const u64 = (v: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v), 0);
  return b;
};
const i64 = (v: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(v), 0);
  return b;
};
const u32 = (v: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v, 0);
  return b;
};
const u16 = (v: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
};

class Reader {
  private o = 0;
  private b: Buffer;
  constructor(b: Buffer) {
    this.b = b;
  }
  private take(n: number): Buffer {
    if (this.o + n > this.b.length) throw new Error("account data too short");
    // subarray of a Buffer is a Buffer; some typings widen it to Uint8Array.
    const s = this.b.subarray(this.o, this.o + n) as Buffer;
    this.o += n;
    return s;
  }
  skip(n: number) {
    this.take(n);
  }
  key() {
    return new PublicKey(this.take(32));
  }
  bytes(n: number) {
    return Buffer.from(this.take(n));
  }
  u8() {
    return this.take(1)[0];
  }
  bool() {
    return this.u8() !== 0;
  }
  u16() {
    return this.take(2).readUInt16LE(0);
  }
  u32() {
    return this.take(4).readUInt32LE(0);
  }
  u64() {
    return Number(this.take(8).readBigUInt64LE(0));
  }
  i64() {
    return Number(this.take(8).readBigInt64LE(0));
  }
  /** I80F48 stored as little-endian i128. */
  fixed() {
    const s = this.take(16);
    const bits = (s.readBigInt64LE(8) << 64n) | s.readBigUInt64LE(0);
    return Number(bits) / 2 ** 48;
  }
}

// ---------------------------------------------------------------- accounts

export interface VaultParams {
  feedId: string;
  lossBudgetBps: number;
  feeBps: number;
  maxConfBps: number;
  sigmaBps: number;
  depositCap: number;
  positionCap: number;
  tradingCutoffSecs: number;
  withdrawWindowSecs: number;
}

export interface Vault {
  address: PublicKey;
  authority: PublicKey;
  vaultId: number;
  usdcMint: PublicKey;
  params: VaultParams;
  totalShares: number;
  deployed: number;
  openMarkets: number;
  epoch: number;
  epochStartNav: number;
  epochAllocated: number;
  lastEpochEndTs: number;
  paused: boolean;
  totalAllocated: number;
  totalReturned: number;
  totalFees: number;
  totalVolume: number;
}

export interface Market extends Pool {
  address: PublicKey;
  vault: PublicKey;
  marketId: number;
  usdcMint: PublicKey;
  feedId: string;
  createdTs: number;
  /** USD */
  strike: number;
  strikeRaw: number;
  allocation: number;
  feeBps: number;
  maxConfBps: number;
  tradingCutoffSecs: number;
  positionCap: number;
  sigmaBps: number;
  soldBelow: number;
  soldAbove: number;
  collected: number;
  fees: number;
  status: Status;
  settled: boolean;
  resolvedPrice: number;
  resolvedPublishTs: number;
  trades: number;
  openPositions: number;
}

export interface Position {
  address: PublicKey;
  owner: PublicKey;
  market: PublicKey;
  payoutBelow: number;
  payoutAbove: number;
  paid: number;
}

function reader(name: string, data: Buffer): Reader {
  if (!disc(`account:${name}`).equals(data.subarray(0, 8))) throw new Error(`not a ${name} account`);
  const r = new Reader(data);
  r.skip(8);
  return r;
}

export function decodeVault(address: PublicKey, data: Buffer): Vault {
  const r = reader("Vault", data);
  return {
    address,
    authority: r.key(),
    vaultId: r.u64(),
    usdcMint: r.key(),
    params: {
      feedId: r.bytes(32).toString("hex"),
      lossBudgetBps: r.u16(),
      feeBps: r.u16(),
      maxConfBps: r.u16(),
      sigmaBps: r.u32(),
      depositCap: r.u64(),
      positionCap: r.u64(),
      tradingCutoffSecs: r.u32(),
      withdrawWindowSecs: r.u32(),
    },
    totalShares: r.u64(),
    deployed: r.u64(),
    openMarkets: r.u32(),
    epoch: r.u64(),
    epochStartNav: r.u64(),
    epochAllocated: r.u64(),
    lastEpochEndTs: r.i64(),
    paused: r.bool(),
    totalAllocated: r.u64(),
    totalReturned: r.u64(),
    totalFees: r.u64(),
    totalVolume: r.u64(),
  };
}

export function decodeMarket(address: PublicKey, data: Buffer): Market {
  const r = reader("Market", data);
  const vault = r.key();
  const marketId = r.u64();
  const usdcMint = r.key();
  const feedId = r.bytes(32).toString("hex");
  const createdTs = r.i64();
  const expiryTs = r.i64();
  const strikeRaw = r.i64();
  return {
    address,
    vault,
    marketId,
    usdcMint,
    feedId,
    createdTs,
    expiryTs,
    strikeRaw,
    strike: strikeRaw / PRICE_SCALE,
    allocation: r.u64(),
    feeBps: r.u16(),
    maxConfBps: r.u16(),
    tradingCutoffSecs: r.u32(),
    positionCap: r.u64(),
    sigmaBps: r.u32(),
    l0: r.fixed(),
    reserveBelow: r.fixed(),
    reserveAbove: r.fixed(),
    lpBelow: r.fixed(),
    lpAbove: r.fixed(),
    lastAccrualTs: r.i64(),
    soldBelow: r.u64(),
    soldAbove: r.u64(),
    collected: r.u64(),
    fees: r.u64(),
    status: STATUSES[r.u8()],
    settled: r.bool(),
    resolvedPrice: r.i64() / PRICE_SCALE,
    resolvedPublishTs: r.i64(),
    trades: r.u32(),
    openPositions: r.u32(),
  };
}

export function decodePosition(address: PublicKey, data: Buffer): Position {
  const r = reader("Position", data);
  return {
    address,
    owner: r.key(),
    market: r.key(),
    payoutBelow: r.u64(),
    payoutAbove: r.u64(),
    paid: r.u64(),
  };
}

export function decodeLpShares(data: Buffer): number {
  const r = reader("LpPosition", data);
  r.key();
  r.key();
  return r.u64();
}

export interface PriceUpdate {
  feedId: string;
  price: number;
  conf: number;
  publishTime: number;
  prevPublishTime: number;
}

/** Pyth `PriceUpdateV2`. */
export function decodePriceUpdate(data: Buffer): PriceUpdate {
  const r = reader("PriceUpdateV2", data);
  r.key();
  if (r.u8() === 0) r.u8();
  const feedId = r.bytes(32).toString("hex");
  const price = r.i64();
  const conf = r.u64();
  r.skip(4);
  return {
    feedId,
    price: price / PRICE_SCALE,
    conf: conf / PRICE_SCALE,
    publishTime: r.i64(),
    prevPublishTime: r.i64(),
  };
}

// ---------------------------------------------------------------- addresses

const pda = (...seeds: (Buffer | Uint8Array)[]) =>
  PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const s = (v: string) => Buffer.from(v);

export const addresses = {
  vault: (authority: PublicKey, vaultId: number) =>
    pda(s("vault"), authority.toBuffer(), u64(vaultId)),
  vaultUsdc: (vault: PublicKey) => pda(s("vault_usdc"), vault.toBuffer()),
  lp: (vault: PublicKey, owner: PublicKey) => pda(s("lp"), vault.toBuffer(), owner.toBuffer()),
  market: (vault: PublicKey, marketId: number) => pda(s("market"), vault.toBuffer(), u64(marketId)),
  marketUsdc: (market: PublicKey) => pda(s("market_usdc"), market.toBuffer()),
  position: (market: PublicKey, owner: PublicKey) =>
    pda(s("position"), market.toBuffer(), owner.toBuffer()),
};

export const ata = (mint: PublicKey, owner: PublicKey) =>
  getAssociatedTokenAddressSync(mint, owner, true);

export const createAta = (payer: PublicKey, mint: PublicKey, owner: PublicKey) =>
  createAssociatedTokenAccountIdempotentInstruction(payer, ata(mint, owner), owner, mint);

export const computeLimit = (units: number) =>
  ComputeBudgetProgram.setComputeUnitLimit({ units });

// ---------------------------------------------------------------- instructions

type Meta = [PublicKey, "r" | "w" | "s" | "ws"];

function instruction(name: string, metas: Meta[], ...args: Buffer[]): TransactionInstruction {
  const keys: AccountMeta[] = metas.map(([pubkey, m]) => ({
    pubkey,
    isSigner: m.includes("s"),
    isWritable: m.includes("w"),
  }));
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys,
    data: Buffer.concat([disc(`global:${name}`), ...args]),
  });
}

const TOKEN: Meta = [TOKEN_PROGRAM_ID, "r"];
const SYSTEM: Meta = [SystemProgram.programId, "r"];

export function initVault(
  authority: PublicKey,
  vaultId: number,
  usdcMint: PublicKey,
  p: VaultParams,
) {
  const vault = addresses.vault(authority, vaultId);
  const feed = Buffer.from(p.feedId, "hex");
  if (feed.length !== 32) throw new Error("feed id must be 32 bytes of hex");
  return instruction(
    "init_vault",
    [
      [authority, "ws"],
      [vault, "w"],
      [usdcMint, "r"],
      [addresses.vaultUsdc(vault), "w"],
      TOKEN,
      SYSTEM,
    ],
    u64(vaultId),
    feed,
    u16(p.lossBudgetBps),
    u16(p.feeBps),
    u16(p.maxConfBps),
    u32(p.sigmaBps),
    u64(p.depositCap),
    u64(p.positionCap),
    u32(p.tradingCutoffSecs),
    u32(p.withdrawWindowSecs),
  );
}

export const setSigma = (authority: PublicKey, vault: PublicKey, sigmaBps: number) =>
  instruction("set_sigma", [[authority, "s"], [vault, "w"]], u32(sigmaBps));

export const setPaused = (authority: PublicKey, vault: PublicKey, paused: boolean) =>
  instruction("set_paused", [[authority, "s"], [vault, "w"]], Buffer.from([paused ? 1 : 0]));

const lpMetas = (owner: PublicKey, vault: PublicKey, mint: PublicKey): Meta[] => [
  [owner, "ws"],
  [vault, "w"],
  [addresses.vaultUsdc(vault), "w"],
  [ata(mint, owner), "w"],
  [addresses.lp(vault, owner), "w"],
  TOKEN,
  SYSTEM,
];

export const deposit = (owner: PublicKey, v: Vault, amount: number) =>
  instruction("deposit", lpMetas(owner, v.address, v.usdcMint), u64(amount));

export const withdraw = (owner: PublicKey, v: Vault, shares: number) =>
  instruction("withdraw", lpMetas(owner, v.address, v.usdcMint), u64(shares));

export function createMarket(
  v: Vault,
  marketId: number,
  expiryTs: number,
  strikeUsd: number,
  allocation: number,
  priceUpdate: PublicKey,
) {
  const market = addresses.market(v.address, marketId);
  return instruction(
    "create_market",
    [
      [v.authority, "ws"],
      [v.address, "w"],
      [addresses.vaultUsdc(v.address), "w"],
      [v.usdcMint, "r"],
      [market, "w"],
      [addresses.marketUsdc(market), "w"],
      [priceUpdate, "r"],
      TOKEN,
      SYSTEM,
    ],
    u64(marketId),
    i64(expiryTs),
    i64(Math.round(strikeUsd * PRICE_SCALE)),
    u64(allocation),
  );
}

export const buy = (
  owner: PublicKey,
  m: Market,
  side: Side,
  amount: number,
  minPayout: number,
) =>
  instruction(
    "buy",
    [
      [owner, "ws"],
      [m.vault, "r"],
      [m.address, "w"],
      [addresses.marketUsdc(m.address), "w"],
      [ata(m.usdcMint, owner), "w"],
      [addresses.position(m.address, owner), "w"],
      TOKEN,
      SYSTEM,
    ],
    Buffer.from([side === "below" ? 0 : 1]),
    u64(amount),
    u64(minPayout),
  );

export const accrueIx = (market: PublicKey) => instruction("accrue", [[market, "w"]]);

export const resolve = (market: PublicKey, priceUpdate: PublicKey) =>
  instruction("resolve", [[market, "w"], [priceUpdate, "r"]]);

export const voidStale = (market: PublicKey) => instruction("void_stale", [[market, "w"]]);

export const claim = (m: Market, owner: PublicKey) =>
  instruction("claim", [
    [m.address, "w"],
    [addresses.marketUsdc(m.address), "w"],
    [owner, "w"],
    [addresses.position(m.address, owner), "w"],
    [ata(m.usdcMint, owner), "w"],
    TOKEN,
  ]);

export const settleMarket = (m: Market) =>
  instruction("settle_market", [
    [m.vault, "w"],
    [addresses.vaultUsdc(m.vault), "w"],
    [m.address, "w"],
    [addresses.marketUsdc(m.address), "w"],
    TOKEN,
  ]);

// ---------------------------------------------------------------- queries

export async function fetchVault(c: Connection, address: PublicKey): Promise<Vault> {
  const a = await c.getAccountInfo(address);
  if (!a) throw new Error(`vault ${address.toBase58()} not found`);
  return decodeVault(address, a.data);
}

export async function fetchMarket(c: Connection, address: PublicKey): Promise<Market> {
  const a = await c.getAccountInfo(address);
  if (!a) throw new Error(`market ${address.toBase58()} not found`);
  return decodeMarket(address, a.data);
}

const discriminatorFilter = (name: string) => ({
  memcmp: { offset: 0, bytes: bs58.encode(disc(`account:${name}`)) },
});

export async function fetchMarkets(c: Connection, vault: PublicKey): Promise<Market[]> {
  const found = await c.getProgramAccounts(PROGRAM_ID, {
    filters: [discriminatorFilter("Market"), { memcmp: { offset: 8, bytes: vault.toBase58() } }],
  });
  return found
    .map((f) => decodeMarket(f.pubkey, f.account.data))
    .sort((a, b) => a.expiryTs - b.expiryTs || a.strike - b.strike);
}

export async function fetchPositions(
  c: Connection,
  by: { owner?: PublicKey; market?: PublicKey },
): Promise<Position[]> {
  const filters = [discriminatorFilter("Position")];
  if (by.owner) filters.push({ memcmp: { offset: 8, bytes: by.owner.toBase58() } });
  if (by.market) filters.push({ memcmp: { offset: 40, bytes: by.market.toBase58() } });
  const found = await c.getProgramAccounts(PROGRAM_ID, { filters });
  return found.map((f) => decodePosition(f.pubkey, f.account.data));
}

export async function fetchTokenBalance(c: Connection, account: PublicKey): Promise<number> {
  const a = await c.getAccountInfo(account);
  return a ? Number(a.data.readBigUInt64LE(64)) : 0;
}

// ---------------------------------------------------------------- events

export interface BoughtEvent {
  market: PublicKey;
  owner: PublicKey;
  side: Side;
  paid: number;
  fee: number;
  payout: number;
}

/** Payloads (after the discriminator) of one event type emitted by this program. */
function eventReaders(name: string, logs: string[]): Reader[] {
  const want = disc(`event:${name}`);
  const stack: string[] = [];
  const out: Reader[] = [];
  for (const line of logs) {
    const invoke = line.match(/^Program (\w+) invoke/);
    if (invoke) stack.push(invoke[1]);
    else if (/^Program \w+ (success|failed)/.test(line)) stack.pop();
    else if (line.startsWith("Program data: ") && stack.at(-1) === PROGRAM_ID.toBase58()) {
      const data = Buffer.from(line.slice(14), "base64");
      if (!want.equals(data.subarray(0, 8))) continue;
      const r = new Reader(data);
      r.skip(8);
      out.push(r);
    }
  }
  return out;
}

/** Extract `Bought` events from transaction logs. */
export const parseBought = (logs: string[]): BoughtEvent[] =>
  eventReaders("Bought", logs).map((r) => ({
    market: r.key(),
    owner: r.key(),
    side: r.u8() === 0 ? "below" : "atOrAbove",
    paid: r.u64(),
    fee: r.u64(),
    payout: r.u64(),
  }));

export interface MarketCreatedEvent {
  market: PublicKey;
  /** USD: the oracle price the market opened at. */
  spot: number;
  sigmaBps: number;
  allocation: number;
}

export const parseMarketCreated = (logs: string[]): MarketCreatedEvent[] =>
  eventReaders("MarketCreated", logs).map((r) => {
    const market = r.key();
    r.skip(32 + 8 + 8 + 8); // vault, epoch, expiry, strike
    return { market, spot: r.i64() / PRICE_SCALE, sigmaBps: r.u32(), allocation: r.u64() };
  });
