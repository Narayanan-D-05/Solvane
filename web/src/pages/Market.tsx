import { ArrowLeft } from "lucide-react";
import * as floor from "../../../sdk/program.ts";
import { money, type Snapshot } from "../chain.ts";
import { TimeChart } from "../components/charts/TimeChart.tsx";
import { StatusBadge, TradeFeed } from "../components/MarketBits.tsx";
import { TradeTicket } from "../components/TradeTicket.tsx";
import { Card, CardTitle, Empty, Skeleton, Stat, Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/misc.tsx";
import { useSpotCandles, type Histories } from "../lib/history.ts";
import { chance, deadline, question } from "../lib/market.ts";
import { dollars, percent, short } from "../lib/utils.ts";

export function Market({
  address,
  side,
  data,
  now,
  histories,
  refresh,
}: {
  address: string;
  side: "yes" | "no";
  data: Snapshot;
  now: number;
  histories: Histories;
  refresh: () => void;
}) {
  const m = data.markets.find((x) => x.address.toBase58() === address);
  const candles = useSpotCandles(data.spot?.price ?? null);

  if (!m) {
    return (
      <Empty title="Market not found">
        <p>
          <a href="#markets" className="font-semibold underline">
            See all markets
          </a>
        </p>
      </Empty>
    );
  }

  const p = chance(m, now);
  const history = histories[address];
  // The line holds its last value until now (or expiry); the live account is authoritative.
  const end = Math.min(now, m.expiryTs);
  const series = history?.points.map((x) => ({ ts: x.ts, v: x.p })) ?? [];
  if (series.length && m.status === "open") {
    series.push({ ts: Math.max(end, series[series.length - 1].ts), v: p! });
  }
  const first = series[0]?.v;

  return (
    <>
      <a href="#markets" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All markets
      </a>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <header className="lg:col-start-1">
          <div className="mb-2">
            <StatusBadge market={m} now={now} />
          </div>
          <h1 className="font-display text-3xl font-bold leading-tight">{question(m)}</h1>
          <p className="text-sm text-muted-foreground">At {deadline(m)}</p>
        </header>

        <aside className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:sticky lg:top-20">
          <TradeTicket
            key={`${address}-${side}`}
            market={m}
            data={data}
            now={now}
            refresh={refresh}
            initialSide={side === "no" ? "atOrAbove" : "below"}
          />
        </aside>

        <div className="min-w-0 space-y-5 lg:col-start-1">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-display text-5xl font-bold tabular-nums">{p === null ? "–" : percent(p)}</p>
                <p className="text-sm text-muted-foreground">
                  chance of Yes
                  {p !== null && first !== undefined && m.status === "open" && Math.round((p - first) * 100) !== 0 && (
                    <span className="ml-2 font-semibold text-foreground">
                      {p > first ? "up" : "down"} {Math.abs(Math.round((p - first) * 100))} points since opening
                    </span>
                  )}
                </p>
              </div>
              <dl className="flex gap-6">
                <Stat label="Volume" value={money(m.collected)} />
                <Stat label="Trades" value={m.trades} />
                <Stat label="Pool" value={money(m.allocation)} />
              </dl>
            </div>
            {!history ? (
              <Skeleton className="h-64" />
            ) : series.length > 1 ? (
              <TimeChart data={series} label="Chance of Yes" format={percent} domain={[0, 1]} step />
            ) : (
              <p className="grid h-64 place-items-center text-sm text-muted-foreground">
                The price history for this market is no longer available.
              </p>
            )}
          </Card>

          {candles && candles.length > 1 && (
            <Card className="p-5">
              <CardTitle aside="Coinbase reference. Resolution uses Pyth.">SOL against the {dollars(m.strike)} line</CardTitle>
              <TimeChart
                data={candles.map((c) => ({ ts: c.ts, v: c.close }))}
                label="SOL price"
                format={(v) => `$${v.toFixed(2)}`}
                color="var(--muted-foreground)"
                reference={{ v: m.strike, label: `Yes below ${dollars(m.strike)}` }}
                height={220}
              />
            </Card>
          )}

          <Card className="p-5">
            <Tabs defaultValue="activity">
              <TabsList aria-label="Market information">
                <TabsTrigger value="activity">Activity</TabsTrigger>
                <TabsTrigger value="rules">Rules</TabsTrigger>
                <TabsTrigger value="details">Details</TabsTrigger>
              </TabsList>
              <TabsContent value="activity" className="mt-3">
                {history ? <TradeFeed trades={history.trades} /> : <Skeleton className="h-24" />}
              </TabsContent>
              <TabsContent value="rules" className="mt-4 space-y-3 text-sm">
                <p>
                  <b>Yes</b> pays $1 per unit if the first Pyth SOL/USD price at or after {deadline(m)} is
                  below {dollars(m.strike)}. <b>No</b> pays if it is {dollars(m.strike)} or higher.
                </p>
                <p>
                  A drop that recovers before that moment does not count. Trading stops{" "}
                  {Math.round(m.tradingCutoffSecs / 60)} minutes before expiry.
                </p>
                <p>
                  If that price arrives more than 60 seconds late, or its uncertainty exceeds{" "}
                  {m.maxConfBps / 100}% of the price, the market is voided and everyone gets their
                  money back. Anyone can void a market that stays unresolved for 24 hours.
                </p>
                <p>Anyone can resolve it. No person chooses the outcome.</p>
              </TabsContent>
              <TabsContent value="details" className="mt-4">
                <dl className="grid grid-cols-2 gap-4">
                  <Stat label="Swap fee" value={`${m.feeBps / 100}%`} />
                  <Stat label="Opening volatility" value={`${m.sigmaBps / 100}%`} />
                  <Stat label="Limit per wallet, per side" value={money(m.positionCap)} />
                  <Stat label="Market account" value={short(address)} />
                  {m.status !== "open" && m.resolvedPrice > 0 && (
                    <Stat label="Resolution price" value={`$${m.resolvedPrice.toFixed(2)}`} />
                  )}
                  <Stat label="Program" value={short(floor.PROGRAM_ID.toBase58())} />
                </dl>
              </TabsContent>
            </Tabs>
          </Card>
        </div>
      </div>
    </>
  );
}
