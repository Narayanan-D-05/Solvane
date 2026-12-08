import { openingProbability, price } from "../../../sdk/math.ts";
import type * as floor from "../../../sdk/program.ts";
import { when } from "../chain.ts";
import { dollars } from "./utils.ts";

export const question = (m: floor.Market) => `Will SOL be below ${dollars(m.strike)}?`;
export const deadline = (m: floor.Market) => when(m.expiryTs);

export const isTradable = (m: floor.Market, now: number) =>
  m.status === "open" && now < m.expiryTs - m.tradingCutoffSecs;

/** The pool's probability of Yes (below). Settled markets are 0 or 1. */
export function chance(m: floor.Market, now: number): number | null {
  if (m.status === "resolvedBelow") return 1;
  if (m.status === "resolvedAtOrAbove") return 0;
  if (m.status === "void") return null;
  // Once expired the pool is frozen at its last trade.
  return price(m, Math.min(now, m.expiryTs - 1));
}

/** What a plain volatility model would charge for Yes, as a sanity check on the pool. */
export function modelChance(m: floor.Market, spot: number, now: number) {
  return openingProbability(spot, m.strike, m.sigmaBps / 10_000, Math.max(m.expiryTs - now, 1));
}

export function outcomeLabel(m: floor.Market) {
  switch (m.status) {
    case "resolvedBelow":
      return "Yes won";
    case "resolvedAtOrAbove":
      return "No won";
    case "void":
      return "Voided, refunded";
    default:
      return "Open";
  }
}

export const marketHref = (m: floor.Market, side?: "yes" | "no") =>
  `#market/${m.address.toBase58()}${side ? `/${side}` : ""}`;
