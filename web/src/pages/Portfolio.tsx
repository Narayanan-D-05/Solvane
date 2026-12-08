import { useWallet } from "@solana/wallet-adapter-react";
import { motion, AnimatePresence } from "motion/react";
import * as floor from "../../../sdk/program.ts";
import { money, useSend, type Snapshot } from "../chain.ts";
import { StatusBadge } from "../components/MarketBits.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, Empty, PageTitle, Stat } from "../components/ui/misc.tsx";
import { ConnectButton } from "../components/Wallet.tsx";
import { chance, deadline, marketHref, question } from "../lib/market.ts";
import { percent } from "../lib/utils.ts";

/** What a position can be claimed for now; null while the market is open. */
function claimable(m: floor.Market, p: floor.Position) {
  if (m.status === "open") return null;
  if (m.status === "void") return p.paid;
  return m.status === "resolvedBelow" ? p.payoutBelow : p.payoutAbove;
}

export function Portfolio({ data, now, refresh }: { data: Snapshot; now: number; refresh: () => void }) {
  const { publicKey } = useWallet();
  const { busy, send } = useSend(refresh);
  const rows = data.positions
    .map((p) => ({ p, m: data.markets.find((m) => m.address.equals(p.market))! }))
    .filter((r) => r.m)
    .sort((a, b) => a.m.expiryTs - b.m.expiryTs || a.m.strikeRaw - b.m.strikeRaw);

  const open = rows.filter((r) => r.m.status === "open");
  const ready = rows.filter((r) => (claimable(r.m, r.p) ?? 0) > 0);
  const readyTotal = ready.reduce((s, r) => s + claimable(r.m, r.p)!, 0);
  const claimIxs = (list: typeof rows) =>
    list.flatMap(({ m }) => [floor.createAta(publicKey!, m.usdcMint, publicKey!), floor.claim(m, publicKey!)]);

  return (
    <>
      <PageTitle title="Portfolio">Your positions, and anything waiting to be claimed.</PageTitle>
      {!publicKey ? (
        <Empty title="Connect your wallet to see your positions">
          <ConnectButton />
        </Empty>
      ) : rows.length === 0 ? (
        <Empty title="You hold no positions">
          <p>Claimed positions leave this list.</p>
          <Button asChild>
            <a href="#markets">Browse markets</a>
          </Button>
        </Empty>
      ) : (
        <>
          <Card className="mb-5 flex flex-wrap items-center justify-between gap-4 p-5">
            <dl className="flex flex-wrap gap-8">
              <Stat label="In open markets" value={money(open.reduce((s, r) => s + r.p.paid, 0))} />
              <Stat
                label="Most open positions can pay"
                value={money(open.reduce((s, r) => s + Math.max(r.p.payoutBelow, r.p.payoutAbove), 0))}
              />
              <Stat label="Ready to claim" value={money(readyTotal)} />
            </dl>
            {ready.length > 1 && (
              // Four claims fit comfortably in one transaction.
              <Button disabled={busy} onClick={() => send("Claimed", claimIxs(ready.slice(0, 4)))}>
                Claim {Math.min(ready.length, 4)} together
              </Button>
            )}
          </Card>
          <ul className="space-y-3">
            <AnimatePresence>
              {rows.map(({ p, m }) => {
                const due = claimable(m, p);
                const now_ = chance(m, now);
                return (
                  <motion.li key={p.address.toBase58()} layout exit={{ opacity: 0 }}>
                    <Card className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <a href={marketHref(m)} className="font-display text-lg font-bold hover:underline">
                            {question(m)}
                          </a>
                          <StatusBadge market={m} now={now} />
                        </div>
                        <p className="text-xs text-muted-foreground">{deadline(m)}</p>
                        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
                          <span>Paid <b>{money(p.paid)}</b></span>
                          {p.payoutBelow > 0 && (
                            <span><b className="text-yes-ink">Yes</b> pays {money(p.payoutBelow)}</span>
                          )}
                          {p.payoutAbove > 0 && (
                            <span><b className="text-no-ink">No</b> pays {money(p.payoutAbove)}</span>
                          )}
                          {m.status === "open" && now_ !== null && (
                            <span className="text-muted-foreground">Chance of Yes {percent(now_)}</span>
                          )}
                          {m.status.startsWith("resolved") && (
                            <span className="text-muted-foreground">SOL ended at ${m.resolvedPrice.toFixed(2)}</span>
                          )}
                        </div>
                      </div>
                      {due !== null && (
                        <Button
                          variant={due ? "default" : "outline"}
                          disabled={busy}
                          onClick={() => send(due ? `Claimed ${money(due)}` : "Position closed", claimIxs([{ p, m }]))}
                        >
                          {due ? `Claim ${money(due)}` : "Close and recover rent"}
                        </Button>
                      )}
                    </Card>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        </>
      )}
    </>
  );
}
