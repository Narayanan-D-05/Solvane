/** The client's decoders and quotes against accounts produced by the program. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PublicKey } from "@solana/web3.js";
import * as floor from "./program.ts";
import { cdf, inverseCdf, openPool, premiumForPayout, quotePremium, swapIn } from "./math.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/accounts.json", import.meta.url), "utf8"));
const data = (pubkey: string) =>
  Buffer.from(fx.accounts.find((a: { pubkey: string }) => a.pubkey === pubkey).hex, "hex");
const market = floor.decodeMarket(new PublicKey(fx.market), data(fx.market));
const vault = floor.decodeVault(new PublicKey(fx.vault), data(fx.vault));

test("normal distribution", () => {
  assert.ok(Math.abs(cdf(0) - 0.5) < 1e-12);
  assert.ok(Math.abs(cdf(1) - 0.8413447460685429) < 1e-12);
  assert.ok(Math.abs(inverseCdf(0.975) - 1.959963984540054) < 1e-9);
});

test("decodes program accounts", () => {
  assert.equal(vault.openMarkets, 3);
  assert.equal(vault.deployed, 480 * floor.USDC);
  assert.equal(vault.params.lossBudgetBps, 1000);
  assert.equal(market.strike, 195);
  assert.equal(market.status, "open");
  assert.equal(market.collected, 12 * floor.USDC);
  assert.equal(market.marketId, 2);
  assert.ok(market.reserveBelow > 0 && market.l0 > 0);
  assert.ok(market.vault.equals(vault.address));
});

test("derives the same addresses as the program", () => {
  assert.ok(floor.addresses.market(vault.address, 2).equals(market.address));
  assert.ok(floor.addresses.vault(vault.authority, 1).equals(vault.address));
  const position = fx.accounts.at(-1).pubkey as string;
  const decoded = floor.decodePosition(new PublicKey(position), data(position));
  assert.ok(floor.addresses.position(market.address, decoded.owner).equals(decoded.address));
  assert.equal(decoded.paid, 12 * floor.USDC);
});

test("client quotes match the program within 0.1%", () => {
  for (const q of fx.quotes) {
    const side = q.side === 0 ? "below" : "atOrAbove";
    const got = quotePremium(market, side, q.gross, market.feeBps, q.at)!;
    const drift = Math.abs(got - q.payout) / q.payout;
    assert.ok(drift < 0.001, `${side} ${q.gross}: client ${got}, program ${q.payout}`);
  }
});

test("premium for a payout is the smallest that covers it", () => {
  const now = market.createdTs + 60;
  const wanted = 25 * floor.USDC;
  const premium = premiumForPayout(market, "below", wanted, market.feeBps, now)!;
  assert.ok(quotePremium(market, "below", premium, market.feeBps, now)! >= wanted);
  assert.ok(quotePremium(market, "below", premium - 2, market.feeBps, now)! < wanted);
  assert.ok(premium < wanted);
});

test("a fresh pool is fully collateralised and rejects oversized trades", () => {
  const pool = openPool(1000, 0.2, 0, 86400);
  assert.ok(Math.abs(Math.max(pool.reserveBelow, pool.reserveAbove) - 1000) < 1e-6);
  assert.equal(swapIn(pool, "below", 1_000_000, 10), null);
});
