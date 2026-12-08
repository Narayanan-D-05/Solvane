import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { createElement, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import * as floor from "../../sdk/program.ts";

export const RPC_URL = import.meta.env.VITE_RPC_URL ?? "https://api.devnet.solana.com";
export const CLUSTER = import.meta.env.VITE_CLUSTER ?? "devnet";
const PRICE_ACCOUNT = new PublicKey(
  import.meta.env.VITE_PRICE_ACCOUNT ?? floor.SOL_USD_PRICE_ACCOUNT.toBase58(),
);
export const VAULTS: PublicKey[] = String(import.meta.env.VITE_VAULTS ?? "")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean)
  .map((v) => new PublicKey(v));

export interface Snapshot {
  vaults: floor.Vault[];
  idle: Record<string, number>;
  markets: floor.Market[];
  spot: floor.PriceUpdate | null;
  positions: floor.Position[];
  usdc: Record<string, number>;
  shares: Record<string, number>;
}

const REFRESH_MS = 10_000;

/** Everything the app shows, refreshed together so figures stay consistent. */
export function useChain() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    async function load() {
      try {
        if (!VAULTS.length) throw new Error("No vault configured. Set VITE_VAULTS in .env.");
        const vaults = await Promise.all(VAULTS.map((v) => floor.fetchVault(connection, v)));
        const idle: Record<string, number> = {};
        const usdc: Record<string, number> = {};
        const shares: Record<string, number> = {};
        const markets: floor.Market[] = [];
        for (const v of vaults) {
          const key = v.address.toBase58();
          idle[key] = await floor.fetchTokenBalance(connection, floor.addresses.vaultUsdc(v.address));
          markets.push(...(await floor.fetchMarkets(connection, v.address)));
          if (publicKey) {
            usdc[key] = await floor.fetchTokenBalance(connection, floor.ata(v.usdcMint, publicKey));
            const lp = await connection.getAccountInfo(floor.addresses.lp(v.address, publicKey));
            shares[key] = lp ? floor.decodeLpShares(lp.data) : 0;
          }
        }
        const price = await connection.getAccountInfo(PRICE_ACCOUNT);
        const mine = publicKey
          ? await floor.fetchPositions(connection, { owner: publicKey })
          : [];
        if (!live) return;
        setData({
          vaults,
          idle,
          markets,
          spot: price ? floor.decodePriceUpdate(price.data) : null,
          positions: mine,
          usdc,
          shares,
        });
        setError(null);
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    }
    // Never show one wallet's holdings under another.
    setData((d) => (d ? { ...d, positions: [], usdc: {}, shares: {} } : d));
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [connection, publicKey, version]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { data, error, refresh };
}

function explain(e: unknown): string {
  const err = e as Error & { logs?: string[] };
  const text = [err.message, ...(err.logs ?? [])].join("\n");
  if (text.includes("SlippageExceeded")) {
    return "The price moved before your order went through. Check the new quote and try again";
  }
  const program = text.match(/Error Message: ([^\n]+?)\.?$/m);
  if (program) return program[1];
  if (/User rejected/i.test(text)) return "You declined the transaction in your wallet";
  if (/insufficient (funds|lamports)/i.test(text)) {
    return "Not enough funds. You need USDC for the amount and a little SOL for fees";
  }
  return err.message;
}

/** Send one atomic transaction and report what happened in a toast. */
export function useSend(onDone: () => void) {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const [busy, setBusy] = useState(false);

  const send = useCallback(
    async (message: string, instructions: TransactionInstruction[]) => {
      if (!publicKey) return false;
      setBusy(true);
      const id = toast.loading("Waiting for your wallet and the network");
      try {
        const latest = await connection.getLatestBlockhash();
        const tx = new Transaction({ feePayer: publicKey, ...latest }).add(...instructions);
        const signature = await sendTransaction(tx, connection);
        const result = await connection.confirmTransaction({ signature, ...latest });
        if (result.value.err) throw new Error("The transaction failed and nothing changed");
        toast.success(message, {
          id,
          description:
            CLUSTER === "localnet" ? undefined : (
              createElement(
                "a",
                {
                  href: `https://explorer.solana.com/tx/${signature}?cluster=${CLUSTER}`,
                  target: "_blank",
                  rel: "noreferrer",
                },
                "View transaction",
              )
            ),
        });
        onDone();
        return true;
      } catch (e) {
        toast.error(explain(e), { id });
        // Show current prices straight away, in case the market moved.
        onDone();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [connection, publicKey, sendTransaction, onDone],
  );
  return { busy, send };
}

export function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export const money = (base: number) =>
  `$${(base / floor.USDC).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const when = (ts: number) =>
  `${new Date(ts * 1000).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  })} UTC`;

export function countdown(seconds: number) {
  if (seconds <= 0) return "expired";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}
