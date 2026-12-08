import { useConnection } from "@solana/wallet-adapter-react";
import type { Connection } from "@solana/web3.js";
import { useEffect, useState } from "react";
import { fetchCandles, type Candle } from "../../../sdk/history.ts";
import * as floor from "../../../sdk/program.ts";
import { replayHistory, type Point, type ReplayTrade } from "../../../sdk/replay.ts";

export interface Trade extends ReplayTrade {
  signature: string;
  market: string;
  owner: string;
  payout: number;
}

export interface MarketHistory {
  /** Oldest first. */
  trades: Trade[];
  /** Empty if the opening event is no longer available from the RPC node. */
  points: Point[];
}

export type Histories = Record<string, MarketHistory>;

interface Parsed {
  ts: number;
  logs: string[];
}

const BATCH = 6;

// Confirmed transactions never change, so each is fetched once per visit.
const seen = new Map<string, Parsed>();

async function marketHistory(c: Connection, m: floor.Market): Promise<MarketHistory> {
  const signatures = await c.getSignaturesForAddress(m.address, { limit: 200 }, "confirmed");
  // Oldest first.
  const wanted = signatures.filter((s) => !s.err).reverse();
  const trades: Trade[] = [];
  let opened: floor.MarketCreatedEvent | undefined;
  // Small batches: quick to load without tripping public RPC rate limits.
  const missing = wanted.filter((s) => !seen.has(s.signature));
  for (let i = 0; i < missing.length; i += BATCH) {
    await Promise.all(
      missing.slice(i, i + BATCH).map(async (s) => {
        const raw = await c.getTransaction(s.signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        if (!raw) return;
        seen.set(s.signature, {
          ts: raw.blockTime ?? s.blockTime ?? m.createdTs,
          logs: raw.meta?.logMessages ?? [],
        });
      }),
    );
  }
  for (const s of wanted) {
    const tx = seen.get(s.signature);
    // A gap would replay into a wrong price line, so stop at the first one.
    if (!tx) break;
    opened ??= floor.parseMarketCreated(tx.logs).find((e) => e.market.equals(m.address));
    for (const e of floor.parseBought(tx.logs)) {
      if (!e.market.equals(m.address)) continue;
      trades.push({
        signature: s.signature,
        market: m.address.toBase58(),
        owner: e.owner.toBase58(),
        side: e.side,
        paid: e.paid,
        fee: e.fee,
        payout: e.payout,
        ts: tx.ts,
      });
    }
  }
  return { trades, points: opened ? replayHistory(m, opened, trades) : [] };
}

/** Trade history per market, refetched when any market has traded again. */
export function useHistories(markets: floor.Market[]): Histories {
  const { connection } = useConnection();
  const [histories, setHistories] = useState<Histories>({});
  const key = markets.map((m) => `${m.address.toBase58()}:${m.trades}`).join(",");

  useEffect(() => {
    let live = true;
    (async () => {
      // Sequential on purpose: public RPC nodes rate-limit bursts.
      for (const m of markets) {
        try {
          const h = await marketHistory(connection, m);
          if (!live) return;
          setHistories((all) => ({ ...all, [m.address.toBase58()]: h }));
        } catch (e) {
          console.warn("history unavailable", m.address.toBase58(), e);
        }
      }
    })();
    return () => {
      live = false;
    };
    // `key` captures every change that matters in `markets`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, key]);

  return histories;
}

/**
 * SOL/USD for context, from Coinbase. Markets never resolve on this feed, so it
 * is hidden if it disagrees badly with the Pyth price (a test chain with a
 * made-up price). `null` while loading, empty when unavailable.
 */
export function useSpotCandles(pythPrice: number | null): Candle[] | null {
  const [candles, setCandles] = useState<Candle[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => {
      const now = Math.floor(Date.now() / 1000);
      fetchCandles(now - 86_400, now, 900)
        .then((c) => live && setCandles(c.map((k) => ({ ...k, ts: Math.min(k.ts, now) }))))
        .catch(() => live && setCandles((old) => old ?? []));
    };
    load();
    const t = setInterval(load, 120_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  if (candles === null) return null;
  const last = candles.at(-1)?.close;
  if (!last || (pythPrice && Math.abs(last / pythPrice - 1) > 0.05)) return [];
  return candles;
}
