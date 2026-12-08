import { CircleCheck, CircleX, Clock, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import * as floor from "../../../sdk/program.ts";
import { countdown, money, when } from "../chain.ts";
import type { Trade } from "../lib/history.ts";
import { chance, marketHref, outcomeLabel } from "../lib/market.ts";
import { cents, clock, cn, dollars, percent, short } from "../lib/utils.ts";
import { Badge } from "./ui/misc.tsx";

export function StatusBadge({ market: m, now }: { market: floor.Market; now: number }) {
  if (m.status === "open") {
    return now < m.expiryTs ? (
      <Badge tone="live">
        <Clock /> {countdown(m.expiryTs - now)} left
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

/**
 * The price lines you can bet on, highest first, grouped by settlement time.
 * A column on wide screens, a swipeable row on phones.
 */
export function StrikeRail({
  markets,
  selected,
  now,
}: {
  markets: floor.Market[];
  selected: string | undefined;
  now: number;
}) {
  const times = [...new Set(markets.map((m) => m.expiryTs))];
  return (
    <div className="space-y-4">
      {times.map((t) => (
        <section key={t}>
          <h3 className="mb-2 text-xs font-bold text-muted-foreground">Settles {when(t)}</h3>
          <ul className="flex snap-x gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            {markets
              .filter((m) => m.expiryTs === t)
              .map((m) => {
                const key = m.address.toBase58();
                const active = key === selected;
                const p = chance(m, now);
                return (
                  <li key={key} className="min-w-36 shrink-0 snap-start lg:min-w-0">
                    <a
                      href={marketHref(m)}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "relative block rounded-2xl border px-3 py-2.5 transition-colors",
                        active ? "border-transparent" : "border-border bg-card/60 hover:bg-muted",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="strike-active"
                          className="absolute inset-0 rounded-2xl border border-brand/70 bg-gradient-to-r from-brand/20 to-brand-2/10 shadow-[0_0_28px_-10px_var(--brand-2)]"
                          transition={{ type: "spring", stiffness: 420, damping: 36 }}
                        />
                      )}
                      <span className="relative flex items-baseline justify-between gap-2">
                        <span className="text-xs text-muted-foreground">Below</span>
                        <span className="text-sm font-bold">{p === null ? "n/a" : percent(p)}</span>
                      </span>
                      <span className="relative block font-display text-xl font-semibold">{dollars(m.strike)}</span>
                      <span aria-hidden className="relative mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full origin-left bg-gradient-to-r from-brand to-brand-2 transition-transform duration-500"
                          style={{ transform: `scaleX(${p ?? 0})` }}
                        />
                      </span>
                      <span className="sr-only">{p === null ? "" : "chance SOL ends below this price"}</span>
                    </a>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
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
    <ul className="text-sm">
      {[...trades]
        .sort((a, b) => b.ts - a.ts)
        .slice(0, limit)
        .map((t) => {
          const m = markets?.find((x) => x.address.toBase58() === t.market);
          const yes = t.side === "below";
          return (
            <li
              key={t.signature}
              className="flex items-center gap-3 border-b border-border py-2.5 last:border-0"
            >
              <span
                className={cn(
                  "w-11 shrink-0 rounded-lg py-0.5 text-center text-xs font-bold",
                  yes ? "bg-yes/14 text-yes-ink" : "bg-no/14 text-no-ink",
                )}
              >
                {yes ? "Yes" : "No"}
              </span>
              <span className="min-w-0 truncate text-muted-foreground">
                {short(t.owner)}
                {m && (
                  <a href={marketHref(m)} className="ml-2 font-semibold text-foreground hover:underline">
                    below {dollars(m.strike)}
                  </a>
                )}
              </span>
              <span className="ml-auto font-bold">{money(t.paid)}</span>
              <span className="w-10 text-right text-muted-foreground">{cents(t.paid / t.payout)}</span>
              <span className="w-11 text-right text-muted-foreground">{clock(t.ts)}</span>
            </li>
          );
        })}
    </ul>
  );
}
