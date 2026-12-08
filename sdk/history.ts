/**
 * Historical SOL/USD candles from Coinbase's public API.
 *
 * Used for volatility and the backtest because Pyth's history endpoints require
 * an API key. Resolution on-chain always uses Pyth.
 */
export interface Candle {
  ts: number;
  close: number;
}

export async function fetchCandles(
  fromTs: number,
  toTs: number,
  granularity: number,
  product = "SOL-USD",
): Promise<Candle[]> {
  const out = new Map<number, number>();
  const page = 300 * granularity;
  for (let start = fromTs; start < toTs; start += page) {
    const end = Math.min(start + page, toTs);
    const url =
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=${granularity}` +
      `&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`;
    // Browsers do not allow setting User-Agent.
    const res = await fetch(
      url,
      "window" in globalThis ? undefined : { headers: { "user-agent": "floor-client" } },
    );
    if (!res.ok) throw new Error(`candles: HTTP ${res.status}`);
    // [time, low, high, open, close, volume]; time marks the start of the bucket.
    for (const row of (await res.json()) as number[][]) out.set(row[0] + granularity, row[4]);
    await new Promise((r) => setTimeout(r, 150));
  }
  return [...out].sort((a, b) => a[0] - b[0]).map(([ts, close]) => ({ ts, close }));
}
