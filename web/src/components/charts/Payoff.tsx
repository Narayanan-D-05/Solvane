import { money } from "../../chain.ts";
import { dollars } from "../../lib/utils.ts";

/**
 * What a purchase pays across SOL prices at expiry: a step at the strike. The
 * yellow line is the product's floor.
 */
export function Payoff({
  side,
  strike,
  premium,
  payout,
}: {
  side: "below" | "atOrAbove";
  strike: number;
  premium: number;
  payout: number;
}) {
  const below = side === "below";
  const zone = (wins: boolean, range: string) => (
    <div className="flex min-w-0 flex-col justify-end text-center">
      <p className="text-xs text-muted-foreground">You receive</p>
      <p className={`mb-2 font-display text-xl font-bold tabular-nums ${wins ? "" : "text-muted-foreground"}`}>
        {wins ? money(payout) : "$0.00"}
      </p>
      <div className={`border-t-[6px] border-brand transition-[height] ${wins ? "h-20 bg-brand/15" : "h-1.5"}`} />
      <p className="border-t border-border pt-2 text-xs text-muted-foreground">{range}</p>
    </div>
  );

  return (
    <figure
      className="m-0"
      aria-label={`If SOL ends ${below ? "below" : "at or above"} ${dollars(strike)} you receive ${money(payout)}, otherwise nothing. You pay ${money(premium)} either way.`}
    >
      <div className="grid grid-cols-2 items-end">
        {zone(below, `SOL ends below ${dollars(strike)}`)}
        {zone(!below, `At or above ${dollars(strike)}`)}
      </div>
      <figcaption className="mt-3 text-xs text-muted-foreground">
        You pay {money(premium)} either way, so you gain {money(payout - premium)} if it pays and lose{" "}
        {money(premium)} if it does not.
      </figcaption>
    </figure>
  );
}
