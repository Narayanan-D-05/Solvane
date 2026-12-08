import { useState } from "react";
import { money, when, type Snapshot } from "../chain.ts";
import { Ladder } from "../components/charts/Bars.tsx";
import { TimeChart } from "../components/charts/TimeChart.tsx";
import { MarketCard } from "../components/MarketBits.tsx";
import { Card, CardTitle, Empty, PageTitle, Skeleton, Stat, Tabs, TabsList, TabsTrigger } from "../components/ui/misc.tsx";
import { useSpotCandles, type Histories } from "../lib/history.ts";
import { chance, isTradable, marketHref } from "../lib/market.ts";
import { dollars } from "../lib/utils.ts";

export function Markets({ data, now, histories }: { data: Snapshot; now: number; histories: Histories }) {
  const [tab, setTab] = useState<"open" | "ended">("open");
  const spot = data.spot?.price ?? null;
  const candles = useSpotCandles(spot);

  const open = data.markets.filter((m) => m.status === "open").sort((a, b) => a.expiryTs - b.expiryTs || b.strikeRaw - a.strikeRaw);
  const ended = data.markets.filter((m) => m.status !== "open").sort((a, b) => b.expiryTs - a.expiryTs || b.strikeRaw - a.strikeRaw);
  const shown = tab === "open" ? open : ended;
  // The nearest expiry that is still trading drives the distribution chart.
  const nearest = open.find((m) => isTradable(m, now))?.expiryTs;
  const ladder = open.filter((m) => m.expiryTs === nearest);
  const volume = data.markets.reduce((sum, m) => sum + m.collected, 0);
  const atRisk = data.vaults.reduce((sum, v) => sum + v.deployed, 0);

  return (
    <>
      <PageTitle title="Where will SOL end?">
        Buy Yes to be paid if SOL finishes below a price, No if it finishes at or above it. Each $1
        of payout costs its price in cents, and that cost is the most you can lose.
      </PageTitle>

      <dl className="mb-6 grid grid-cols-2 gap-4 rounded-2xl border border-border bg-card p-5 md:grid-cols-4">
        <Stat label="SOL, from Pyth" value={spot === null ? "–" : `$${spot.toFixed(2)}`} />
        <Stat label="Open markets" value={open.length} />
        <Stat label="Premium volume" value={money(volume)} />
        <Stat label="Underwriter funds at risk" value={money(atRisk)} />
      </dl>

      <div className="mb-8 grid gap-4 lg:grid-cols-5">
        <Card className="min-w-0 p-5 lg:col-span-3">
          <CardTitle aside="Coinbase reference. Markets resolve on Pyth.">SOL price, last 24 hours</CardTitle>
          {candles === null ? (
            <Skeleton className="h-64" />
          ) : candles.length > 1 ? (
            <TimeChart
              data={candles.map((c) => ({ ts: c.ts, v: c.close }))}
              label="SOL price"
              format={(v) => `$${v.toFixed(2)}`}
              color="var(--muted-foreground)"
              reference={
                ladder.length
                  ? { v: ladder[Math.floor(ladder.length / 2)].strike, label: `${dollars(ladder[Math.floor(ladder.length / 2)].strike)} market` }
                  : undefined
              }
            />
          ) : (
            <p className="grid h-64 place-items-center text-center text-sm text-muted-foreground">
              The reference price chart is unavailable. Markets are unaffected.
            </p>
          )}
        </Card>
        <Card className="min-w-0 p-5 lg:col-span-2">
          <CardTitle aside={nearest ? when(nearest) : undefined}>Chance SOL ends below</CardTitle>
          {ladder.length ? (
            <>
              <Ladder
                rows={ladder.map((m) => ({
                  key: m.address.toBase58(),
                  label: `Below ${dollars(m.strike)}`,
                  p: chance(m, now) ?? 0,
                  href: marketHref(m),
                }))}
              />
              <p className="mt-4 text-xs text-muted-foreground">
                Each bar is that market’s own price. Prices move only when someone trades, so
                neighbouring bars can briefly disagree.
              </p>
            </>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">No market is trading right now.</p>
          )}
        </Card>
      </div>

      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">Markets</h2>
        <Tabs value={tab} onValueChange={(v) => setTab(v as "open" | "ended")}>
          <TabsList aria-label="Market status">
            <TabsTrigger value="open">Open ({open.length})</TabsTrigger>
            <TabsTrigger value="ended">Ended ({ended.length})</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {shown.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((m) => (
            <MarketCard key={m.address.toBase58()} market={m} now={now} histories={histories} />
          ))}
        </div>
      ) : (
        <Empty title={tab === "open" ? "No open markets" : "Nothing has ended yet"}>
          <p>
            {tab === "open"
              ? "New markets open after the previous ones settle."
              : "Resolved markets appear here after their expiry."}
          </p>
        </Empty>
      )}
    </>
  );
}
