import { CircleCheck, CircleX, Clock, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import * as floor from "../../../sdk/program.ts";
import { countdown, money } from "../chain.ts";
import type { Histories, Trade } from "../lib/history.ts";
import { chance, deadline, isTradable, marketHref, outcomeLabel, question } from "../lib/market.ts";
import { cents, clock, dollars, percent, short } from "../lib/utils.ts";
import { Sparkline } from "./charts/TimeChart.tsx";
import { Button } from "./ui/button.tsx";
import { Badge, Card } from "./ui/misc.tsx";

export function StatusBadge({ market: m, now }: { market: floor.Market; now: number }) {
  if (m.status === "open") {
    return now < m.expiryTs ? (
      <Badge tone="live">
        <Clock /> {countdown(m.expiryTs - now)}
      </Badge>
    ) : (
      <Badge>
        <Clock /> Resolving
      </Badge>
    );
  }
  const Icon = m.status === "void" ? RotateCcw : m.status === "resolvedBelow" ? CircleCheck : CircleX;
  return (
    <Badge tone={m.status === "void" ? "neutral" : m.status === "resolvedBelow" ? "good" : "bad"}>
      <Icon /> {outcomeLabel(m)}
    </Badge>
  );
}

export function MarketCard({
  market: m,
  now,
  histories,
}: {
  market: floor.Market;
  now: number;
  histories: Histories;
}) {
  const p = chance(m, now);
  const points = histories[m.address.toBase58()]?.points.map((x) => x.p) ?? [];
  const live = isTradable(m, now);

  return (
    <motion.div layout className="h-full">
      <Card className="flex h-full flex-col p-4 transition-colors hover:border-ring">
        <a
          href={marketHref(m)}
          className="flex items-start justify-between gap-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div>
            <h3 className="font-display text-lg font-bold leading-snug">{question(m)}</h3>
            <p className="text-xs text-muted-foreground">{deadline(m)}</p>
          </div>
          <div className="text-right">
            <p className="font-display text-3xl font-bold tabular-nums">{p === null ? "–" : percent(p)}</p>
            <p className="text-xs text-muted-foreground">chance of Yes</p>
          </div>
        </a>
        <div className="my-3">
          <Sparkline values={points} label={`Chance of Yes over time, now ${p === null ? "void" : percent(p)}`} />
        </div>
        <div className="mt-auto">
          {live && p !== null ? (
            <div className="grid grid-cols-2 gap-2">
              <Button asChild variant="yes">
                <a href={marketHref(m, "yes")}>Buy Yes {cents(p)}</a>
              </Button>
              <Button asChild variant="no">
                <a href={marketHref(m, "no")}>Buy No {cents(1 - p)}</a>
              </Button>
            </div>
          ) : (
            <Button asChild variant="outline" className="w-full">
              <a href={marketHref(m)}>View market</a>
            </Button>
          )}
          <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
            <span className="tabular-nums">{money(m.collected)} volume</span>
            <StatusBadge market={m} now={now} />
          </div>
        </div>
      </Card>
    </motion.div>
  );
}

export function TradeFeed({
  trades,
  markets,
  limit = 12,
}: {
  trades: Trade[];
  /** Pass to name the market on each row. */
  markets?: floor.Market[];
  limit?: number;
}) {
  if (!trades.length) return <p className="py-6 text-center text-sm text-muted-foreground">No trades yet.</p>;
  return (
    <ul className="divide-y divide-border text-sm">
      {[...trades]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, limit)
        .map((t) => {
          const m = markets?.find((x) => x.address.toBase58() === t.market);
          return (
            <li key={t.signature} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
              <span className="flex items-center gap-2">
                <span
                  className={`w-9 rounded-md py-0.5 text-center text-xs font-bold ${t.side === "below" ? "bg-yes/12 text-yes-ink" : "bg-no/12 text-no-ink"}`}
                >
                  {t.side === "below" ? "Yes" : "No"}
                </span>
                <span className="text-muted-foreground">{short(t.owner)}</span>
                {m && (
                  <a href={marketHref(m)} className="font-semibold underline-offset-2 hover:underline">
                    below {dollars(m.strike)}
                  </a>
                )}
              </span>
              <span className="tabular-nums">
                <b>{money(t.paid)}</b>
                <span className="text-muted-foreground">
                  {" "}
                  at {cents(t.paid / t.payout)} · {clock(t.ts)}
                </span>
              </span>
            </li>
          );
        })}
    </ul>
  );
}
