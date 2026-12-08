/**
 * Rebuild a market's probability history from its events: reopen the pool as the
 * program did, then apply each purchase in order. Time decay does not move the
 * price, so the line only changes on trades.
 */
import { openPool, openingProbability, price, swapIn, type Side } from "./math.ts";
import type { MarketCreatedEvent } from "./program.ts";

export interface ReplayTrade {
  ts: number;
  side: Side;
  paid: number;
  fee: number;
}

export interface Point {
  ts: number;
  /** Probability of `Below`, 0 to 1. */
  p: number;
}

export function replayHistory(
  market: { createdTs: number; expiryTs: number; strike: number },
  opened: MarketCreatedEvent,
  /** Oldest first. */
  trades: ReplayTrade[],
): Point[] {
  const tau = market.expiryTs - market.createdTs;
  const p0 = openingProbability(opened.spot, market.strike, opened.sigmaBps / 10_000, tau);
  let pool = openPool(opened.allocation, p0, market.createdTs, market.expiryTs);
  const points: Point[] = [{ ts: market.createdTs, p: p0 }];
  for (const t of trades) {
    const r = swapIn(pool, t.side, t.paid - t.fee, t.ts);
    if (!r) continue;
    pool = r.pool;
    points.push({ ts: t.ts, p: price(pool, t.ts) });
  }
  return points;
}
