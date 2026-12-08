import { useEffect, useState } from "react";
import { money, when, type Snapshot } from "../chain.ts";
import { SplitBars } from "../components/charts/Bars.tsx";
import { TimeChart } from "../components/charts/TimeChart.tsx";
import { TradeFeed } from "../components/MarketBits.tsx";
import { Card, CardTitle, PageTitle, Skeleton, Stat } from "../components/ui/misc.tsx";
import type { Histories } from "../lib/history.ts";
import { dollars } from "../lib/utils.ts";

interface Group {
  wallets: number;
  trades: number;
  covers: number;
  volume: number;
  fees: number;
}
interface Published {
  updatedAt: number;
  external: Group;
  bot: Group;
  team: Group;
  markets: { total: number; open: number; resolved: number; voided: number };
}

/** Indexer output, which separates outside users from team and bot wallets. */
function usePublished() {
  const [stats, setStats] = useState<Published | null | "missing">(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/stats.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((s) => live && setStats(s))
        .catch(() => live && setStats((old) => (old && old !== "missing" ? old : "missing")));
    load();
    const t = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return stats;
}

export function Activity({ data, histories }: { data: Snapshot | null; histories: Histories }) {
  const stats = usePublished();
  const markets = data?.markets ?? [];
  const trades = markets.flatMap((m) => histories[m.address.toBase58()]?.trades ?? []);
  let total = 0;
  const cumulative = [...trades].sort((a, b) => a.ts - b.ts).map((t) => ({ ts: t.ts, v: (total += t.paid) }));
  const bars = [...markets]
    .sort((a, b) => b.expiryTs - a.expiryTs || b.strikeRaw - a.strikeRaw)
    .slice(0, 12)
    .map((m) => {
      const own = histories[m.address.toBase58()]?.trades ?? [];
      const sum = (side: string) => own.filter((t) => t.side === side).reduce((s, t) => s + t.paid, 0);
      return { key: m.address.toBase58(), label: `Below ${dollars(m.strike)}`, yes: sum("below"), no: sum("atOrAbove") };
    })
    .filter((r) => r.yes + r.no > 0);

  const block = (title: string, g: Group) => (
    <Card className="p-5">
      <CardTitle>{title}</CardTitle>
      <dl className="grid grid-cols-2 gap-4">
        <Stat label="Wallets" value={g.wallets} />
        <Stat label="Trades" value={g.trades} />
        <Stat label="Premium volume" value={money(g.volume)} />
        <Stat label="Fees" value={money(g.fees)} />
      </dl>
    </Card>
  );

  return (
    <>
      <PageTitle title="Activity">Everything here is counted from on-chain purchases.</PageTitle>

      {stats === null ? (
        <Skeleton className="mb-5 h-36" />
      ) : stats === "missing" ? (
        <Card className="mb-5 p-5 text-sm text-muted-foreground">
          The breakdown by user type appears after the indexer runs.
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {block("Outside users", stats.external)}
            {block("Bot", stats.bot)}
            {block("Team", stats.team)}
          </div>
          <p className="mb-5 mt-2 text-xs text-muted-foreground">
            {stats.markets.total} markets: {stats.markets.open} open, {stats.markets.resolved} resolved by
            Pyth, {stats.markets.voided} voided. Updated {when(stats.updatedAt)}.
          </p>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0 p-5">
          <CardTitle aside="All wallets, including bot and team">Cumulative volume</CardTitle>
          {cumulative.length > 1 ? (
            <TimeChart
              data={cumulative}
              label="Volume"
              format={(v) => `$${(v / 1e6).toFixed(0)}`}
              domain={[0, total * 1.05]}
              step
            />
          ) : (
            <p className="py-16 text-center text-sm text-muted-foreground">The chart appears after two trades.</p>
          )}
        </Card>
        <Card className="min-w-0 p-5">
          <CardTitle>Volume by market</CardTitle>
          {bars.length ? (
            <SplitBars rows={bars} format={money} />
          ) : (
            <p className="py-16 text-center text-sm text-muted-foreground">No volume yet.</p>
          )}
        </Card>
        <Card className="p-5 lg:col-span-2">
          <CardTitle>Latest trades</CardTitle>
          <TradeFeed trades={trades} markets={markets} limit={20} />
        </Card>
      </div>
    </>
  );
}
