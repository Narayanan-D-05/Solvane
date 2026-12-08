/**
 * The trading screen: price lines on the left, chart in the middle, order panel
 * on the right. On phones they stack in that order.
 */
import { useEffect, useState } from "react";
import type { Side } from "../../../sdk/math.ts";
import { money, type Snapshot } from "../chain.ts";
import { TimeChart } from "../components/charts/TimeChart.tsx";
import { StatusBadge, StrikeRail } from "../components/MarketBits.tsx";
import { TradeTicket } from "../components/TradeTicket.tsx";
import { Card, Empty, Skeleton, Stat, Tabs, TabsList, TabsTrigger } from "../components/ui/misc.tsx";
import { useSpotCandles, type Histories } from "../lib/history.ts";
import { chance, deadline, isTradable } from "../lib/market.ts";
import { dollars, percent } from "../lib/utils.ts";
import { MarketInfo } from "./Market.tsx";

export function Markets({
  data,
  now,
  histories,
  refresh,
  address,
  side,
}: {
  data: Snapshot;
  now: number;
  histories: Histories;
  refresh: () => void;
  /** Market chosen in the URL, if any. */
  address?: string;
  side: "yes" | "no";
}) {
  const open = data.markets
    .filter((m) => m.status === "open")
    .sort((a, b) => a.expiryTs - b.expiryTs || b.strikeRaw - a.strikeRaw);
  const ended = data.markets
    .filter((m) => m.status !== "open")
    .sort((a, b) => b.expiryTs - a.expiryTs || b.strikeRaw - a.strikeRaw);

  // With nothing chosen, start on the middle price line of the next settlement.
  const next = open.find((m) => isTradable(m, now))?.expiryTs;
  const ladder = open.filter((m) => m.expiryTs === next);
  const m =
    data.markets.find((x) => x.address.toBase58() === address) ??
    ladder[Math.floor(ladder.length / 2)] ??
    open[0] ??
    ended[0];

  const initialSide: Side = side === "no" ? "atOrAbove" : "below";
  const [picked, setPicked] = useState<Side>(initialSide);
  useEffect(() => setPicked(initialSide), [address, initialSide]);

  const [view, setView] = useState<"price" | "chance">("price");
  const [list, setList] = useState<"open" | "ended">("open");
  const spot = data.spot?.price ?? null;
  const candles = useSpotCandles(spot);

  if (!m) {
    return (
      <Empty title="No markets yet">
        <p>New markets open after the previous ones settle.</p>
      </Empty>
    );
  }

  const key = m.address.toBase58();
  const p = chance(m, now);
  const history = histories[key];
  const series = history?.points.map((x) => ({ ts: x.ts, v: x.p })) ?? [];
  if (series.length && m.status === "open" && p !== null) {
    series.push({ ts: Math.max(Math.min(now, m.expiryTs), series[series.length - 1].ts), v: p });
  }
  const gap = spot === null ? null : spot - m.strike;
  const yes = picked === "below";
  const rail = list === "open" ? open : ended;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_21rem]">
      <div className="min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-1">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold">Pick a price</h2>
          <Tabs value={list} onValueChange={(v) => setList(v as "open" | "ended")}>
            <TabsList aria-label="Market status">
              <TabsTrigger value="open" className="px-2 py-1 text-xs">
                Open
              </TabsTrigger>
              <TabsTrigger value="ended" className="px-2 py-1 text-xs">
                Ended
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {rail.length ? (
          <StrikeRail markets={rail} selected={key} now={now} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {list === "open" ? "No market is open right now." : "Nothing has ended yet."}
          </p>
        )}
      </div>

      <div className="order-3 min-w-0 space-y-4 lg:order-none">
        <Card className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge market={m} now={now} />
            <span className="text-xs text-muted-foreground">Settles {deadline(m)}</span>
          </div>
          <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">
            Will SOL be below <span className="text-brand">{dollars(m.strike)}</span>?
          </h1>

          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
            <Stat label="Chance it will" value={p === null ? "n/a" : percent(p)} />
            <Stat
              label="SOL now (Pyth)"
              value={spot === null ? "n/a" : `$${spot.toFixed(2)}`}
              hint={
                gap === null
                  ? undefined
                  : Math.abs(gap) < 0.005
                    ? "right on the line"
                    : `$${Math.abs(gap).toFixed(2)} ${gap < 0 ? "below" : "above"} the line`
              }
            />
            <Stat label="Traded" value={money(m.collected)} hint={`${m.trades} trades`} />
          </dl>

          <div className="mt-4 mb-3 flex justify-end">
            <Tabs value={view} onValueChange={(v) => setView(v as "price" | "chance")}>
              <TabsList aria-label="Chart">
                <TabsTrigger value="price">SOL price</TabsTrigger>
                <TabsTrigger value="chance">Chance</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {view === "price" ? (
            candles === null ? (
              <Skeleton className="h-80" />
            ) : candles.length > 1 ? (
              <>
                <TimeChart
                  data={candles.map((c) => ({ ts: c.ts, v: c.close }))}
                  label="SOL price"
                  format={(v) => `$${v.toFixed(2)}`}
                  color="var(--brand)"
                  reference={{ v: m.strike, label: dollars(m.strike) }}
                  zone={{
                    side: yes ? "below" : "above",
                    color: yes ? "var(--yes)" : "var(--no)",
                    label: `${yes ? "Yes" : "No"} wins if SOL ends here`,
                  }}
                  height={320}
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  Last 24 hours, Coinbase reference. Markets resolve on Pyth.
                </p>
              </>
            ) : (
              <p className="grid h-80 place-items-center text-center text-sm text-muted-foreground">
                The reference price chart is unavailable. Markets are unaffected.
              </p>
            )
          ) : !history ? (
            <Skeleton className="h-80" />
          ) : series.length > 1 ? (
            <TimeChart data={series} label="Chance of Yes" format={percent} domain={[0, 1]} step height={320} />
          ) : (
            <p className="grid h-80 place-items-center text-sm text-muted-foreground">
              The history for this market is no longer available.
            </p>
          )}
        </Card>
        <MarketInfo key={key} market={m} history={history} />
      </div>

      <aside className="order-2 min-w-0 lg:sticky lg:top-20 lg:order-none lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
        <TradeTicket
          key={`${key}-${side}`}
          market={m}
          data={data}
          now={now}
          refresh={refresh}
          initialSide={initialSide}
          onSideChange={setPicked}
        />
      </aside>
    </div>
  );
}
