/**
 * Floating-point mirror of programs/floor/src/pricing.rs, used for quotes and
 * the backtest. The program is authoritative; buyers protect themselves with
 * `minPayout`.
 *
 * Probabilities are of `Below` (price ends under the strike).
 */

export const SECONDS_PER_YEAR = 31_536_000;
/** Phi^-1(0.99): the program rejects trades past [1%, 99%]. */
export const Z_LIMIT = 2.3263;
export const OPEN_MIN = 0.03;
export const OPEN_MAX = 0.97;

export type Side = "below" | "atOrAbove";

export interface Pool {
  l0: number;
  reserveBelow: number;
  reserveAbove: number;
  lpBelow: number;
  lpAbove: number;
  lastAccrualTs: number;
  expiryTs: number;
}

export const phi = (z: number): number => Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);

/** Standard normal CDF (West, 2009), double precision. */
export function cdf(z: number): number {
  const a = Math.abs(z);
  let tail = 0;
  if (a <= 37) {
    const e = Math.exp((-a * a) / 2);
    if (a < 7.07106781186547) {
      const n =
        ((((((3.52624965998911e-2 * a + 0.700383064443688) * a + 6.37396220353165) * a +
          33.912866078383) * a + 112.079291497871) * a + 221.213596169931) * a + 220.206867912376);
      const d =
        (((((((8.83883476483184e-2 * a + 1.75566716318264) * a + 16.064177579207) * a +
          86.7807322029461) * a + 296.564248779674) * a + 637.333633378831) * a +
          793.826512519948) * a + 440.413735824752);
      tail = (e * n) / d;
    } else {
      const f = a + 1 / (a + 2 / (a + 3 / (a + 4 / (a + 0.65))));
      tail = e / f / 2.506628274631;
    }
  }
  return z > 0 ? 1 - tail : tail;
}

/** Inverse CDF by bisection; plenty fast for client use. */
export function inverseCdf(p: number): number {
  if (!(p > 0 && p < 1)) throw new RangeError(`probability out of range: ${p}`);
  return solve((z) => cdf(z), p, -8, 8);
}

/** Solve f(u) = target for increasing f. */
function solve(f: (u: number) => number, target: number, lo: number, hi: number): number {
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** x = L (u Phi(u) + phi(u) - u), y = L (u Phi(u) + phi(u)) */
function reserves(u: number, l: number): [number, number] {
  const base = u * cdf(u) + phi(u);
  return [l * (base - u), l * base];
}

export function openingProbability(
  spot: number,
  strike: number,
  sigma: number,
  tauSecs: number,
): number {
  const vol = sigma * Math.sqrt(tauSecs / SECONDS_PER_YEAR);
  return cdf((Math.log(strike / spot) + (vol * vol) / 2) / vol);
}

export function openPool(allocation: number, p: number, nowTs: number, expiryTs: number): Pool {
  const u = inverseCdf(p);
  const [x1, y1] = reserves(u, 1);
  const lEff = allocation / Math.max(x1, y1);
  const [x, y] = reserves(u, lEff);
  return {
    l0: lEff / Math.sqrt(expiryTs - nowTs),
    reserveBelow: x,
    reserveAbove: y,
    lpBelow: allocation - x,
    lpAbove: allocation - y,
    lastAccrualTs: nowTs,
    expiryTs,
  };
}

export function accrue(pool: Pool, nowTs: number): Pool {
  const now = Math.min(nowTs, pool.expiryTs);
  if (now <= pool.lastAccrualTs) return pool;
  const ratio = Math.sqrt((pool.expiryTs - now) / (pool.expiryTs - pool.lastAccrualTs));
  const x = pool.reserveBelow * ratio;
  const y = pool.reserveAbove * ratio;
  return {
    ...pool,
    reserveBelow: x,
    reserveAbove: y,
    lpBelow: pool.lpBelow + pool.reserveBelow - x,
    lpAbove: pool.lpAbove + pool.reserveAbove - y,
    lastAccrualTs: now,
  };
}

const lEffective = (pool: Pool, nowTs: number) => pool.l0 * Math.sqrt(pool.expiryTs - nowTs);

/** Current probability of `Below`. */
export function price(pool: Pool, nowTs: number): number {
  const p = accrue(pool, nowTs);
  return cdf((p.reserveAbove - p.reserveBelow) / lEffective(p, nowTs));
}

/** Swap `net` (after fee) into `side`. Returns null if the program would reject it. */
export function swapIn(
  pool: Pool,
  side: Side,
  net: number,
  nowTs: number,
): { payout: number; pool: Pool } | null {
  if (nowTs >= pool.expiryTs || net <= 0) return null;
  const p = accrue(pool, nowTs);
  const l = lEffective(p, nowTs);
  const u =
    side === "below"
      ? solve((v) => reserves(v, l)[1], p.reserveAbove + net, -8, 8)
      : solve((v) => -reserves(v, l)[0], -(p.reserveBelow + net), -8, 8);
  if (!(u > -Z_LIMIT && u < Z_LIMIT)) return null;
  const [x, y] = reserves(u, l);
  const payout =
    side === "below" ? net + (p.reserveBelow - x) : net + (p.reserveAbove - y);
  return { payout, pool: { ...p, reserveBelow: x, reserveAbove: y } };
}

export const feeOn = (gross: number, feeBps: number): number => Math.ceil((gross * feeBps) / 10_000);

/** Payout units received for a gross premium (both in USDC base units). */
export function quotePremium(
  pool: Pool,
  side: Side,
  gross: number,
  feeBps: number,
  nowTs: number,
): number | null {
  const r = swapIn(pool, side, gross - feeOn(gross, feeBps), nowTs);
  return r ? Math.floor(r.payout) : null;
}

/** Smallest gross premium that buys at least `payout`; null if the pool cannot supply it. */
export function premiumForPayout(
  pool: Pool,
  side: Side,
  payout: number,
  feeBps: number,
  nowTs: number,
): number | null {
  let lo = 0;
  // A unit costs at most 1 USDC before fees.
  let hi = Math.ceil(payout * 1.1) + 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    const got = quotePremium(pool, side, mid, feeBps, nowTs);
    if (got === null || got >= payout) hi = mid;
    else lo = mid;
  }
  const got = quotePremium(pool, side, hi, feeBps, nowTs);
  return got !== null && got >= payout ? hi : null;
}

/** Annualised realised volatility from evenly spaced closes. */
export function realisedVol(closes: number[], spacingSecs: number): number {
  const r = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  if (r.length < 2) throw new Error("need at least three prices");
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt((variance * SECONDS_PER_YEAR) / spacingSecs);
}
