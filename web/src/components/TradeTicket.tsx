import { useWallet } from "@solana/wallet-adapter-react";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { premiumForPayout, price, quotePremium, swapIn, type Side } from "../../../sdk/math.ts";
import * as floor from "../../../sdk/program.ts";
import { money, useSend, type Snapshot } from "../chain.ts";
import { isTradable, modelChance, outcomeLabel } from "../lib/market.ts";
import { cents, dollars, percent } from "../lib/utils.ts";
import { Payoff } from "./charts/Payoff.tsx";
import { TermsCheck, useTerms } from "./Terms.tsx";
import { Button } from "./ui/button.tsx";
import { Card, Input, Tabs, TabsList, TabsTrigger } from "./ui/misc.tsx";
import { ConnectButton } from "./Wallet.tsx";

const SLIPPAGE = 0.01;
const MIN_PREMIUM = 100_000;
/** Warn when the pool charges this much more per dollar than the model estimate. */
const RICH = 0.1;
const CHIPS = { spend: [1, 5, 10, 25], receive: [10, 25, 50, 100] };

type Mode = keyof typeof CHIPS;

interface Quote {
  premium: number;
  payout: number;
  after: number;
}

function getQuote(m: floor.Market, side: Side, mode: Mode, text: string, now: number): Quote | string {
  const value = Math.round(Number(text) * floor.USDC);
  if (!text) return "Enter an amount.";
  if (!Number.isFinite(value) || value <= 0) return "Enter a number greater than zero.";
  const premium = mode === "spend" ? value : premiumForPayout(m, side, value, m.feeBps, now);
  const tooBig = "That is more than this market can supply. Try a smaller amount.";
  if (premium === null) return tooBig;
  if (premium < MIN_PREMIUM) return "The minimum purchase is $0.10.";
  const payout = quotePremium(m, side, premium, m.feeBps, now);
  if (payout === null) return tooBig;
  const fee = Math.ceil((premium * m.feeBps) / 10_000);
  const next = swapIn(m, side, premium - fee, now)!;
  return { premium, payout, after: price(next.pool, now) };
}

export function TradeTicket({
  market: m,
  data,
  now,
  refresh,
  initialSide,
  onSideChange,
}: {
  market: floor.Market;
  data: Snapshot;
  now: number;
  refresh: () => void;
  initialSide: Side;
  /** Lets the chart shade the winning side. */
  onSideChange?: (side: Side) => void;
}) {
  const { publicKey } = useWallet();
  const { accepted, region } = useTerms();
  const { busy, send } = useSend(refresh);
  const [side, setSide] = useState<Side>(initialSide);
  const [mode, setMode] = useState<Mode>("receive");
  const [amount, setAmount] = useState("25");

  const held = data.positions.find((p) => p.market.equals(m.address));
  const heldSide = held ? (side === "below" ? held.payoutBelow : held.payoutAbove) : 0;
  const yes = side === "below";

  if (!isTradable(m, now)) {
    return (
      <Card className="p-5">
        <h2 className="font-display text-lg font-bold">
          {m.status === "open" ? "Trading is closed" : outcomeLabel(m)}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {m.status === "open"
            ? "Waiting for the Pyth price at expiry."
            : m.status === "void"
              ? "There was no reliable price at expiry, so every buyer is refunded in full."
              : `SOL ended at ${dollars(Number(m.resolvedPrice.toFixed(2)))}.`}
        </p>
        {held && (
          <Button asChild className="mt-4 w-full">
            <a href="#portfolio">Go to your position</a>
          </Button>
        )}
      </Card>
    );
  }

  const p = price(m, now);
  const quote = getQuote(m, side, mode, amount, now);
  const q = typeof quote === "string" ? null : quote;
  const average = q ? q.premium / q.payout : null;
  const spot = data.spot?.price ?? null;
  const model = spot !== null ? modelChance(m, spot, now) : null;
  const fair = model === null ? null : yes ? model : 1 - model;
  const vault = m.vault.toBase58();
  const balance = data.usdc[vault];
  const paused = data.vaults.find((v) => v.address.equals(m.vault))?.paused;

  const blocker = paused
    ? "New purchases are paused. Claims and withdrawals still work."
    : q && heldSide + q.payout > m.positionCap
      ? `Limit: ${money(m.positionCap)} of payout per wallet on each side.`
      : q && balance !== undefined && balance < q.premium
        ? `You have ${money(balance)} USDC, less than this costs.`
        : null;

  return (
    <Card className="p-4">
      <h2 className="mb-3 font-display text-base font-semibold">Where will SOL end?</h2>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Outcome">
        {(["below", "atOrAbove"] as const).map((s) => {
          const isYes = s === "below";
          const active = side === s;
          return (
            <Button
              key={s}
              role="radio"
              aria-checked={active}
              variant={active ? (isYes ? "yesSolid" : "noSolid") : isYes ? "yes" : "no"}
              className="h-auto flex-col gap-0 py-2.5"
              onClick={() => {
                setSide(s);
                onSideChange?.(s);
              }}
            >
              <span className="text-base">
                {isYes ? "Yes" : "No"} {cents(isYes ? p : 1 - p)}
              </span>
              <span className="text-xs font-semibold">
                {isYes ? "ends below" : "at or above"} {dollars(m.strike)}
              </span>
            </Button>
          );
        })}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <label htmlFor="amount" className="text-sm font-semibold">
          {mode === "spend" ? "Amount to spend" : "Payout you want"}
        </label>
        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
          <TabsList aria-label="Amount type">
            <TabsTrigger value="receive" className="py-1 text-xs">
              Receive
            </TabsTrigger>
            <TabsTrigger value="spend" className="py-1 text-xs">
              Spend
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="relative mt-2">
        <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
          $
        </span>
        <Input
          id="amount"
          inputMode="decimal"
          className="h-14 pl-7 pr-16 font-display text-2xl"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
        />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          USDC
        </span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {CHIPS[mode].map((c) => (
          <Button key={c} variant="outline" size="sm" onClick={() => setAmount(String(c))}>
            ${c}
          </Button>
        ))}
      </div>

      {typeof quote === "string" && (
        <p role="alert" className="mt-4 text-sm text-bad">
          {quote}
        </p>
      )}

      {q && (
        <>
          <div className="mt-4 rounded-2xl bg-gradient-to-br from-brand/16 to-brand-2/10 p-3 ring-1 ring-inset ring-brand/25">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">You pay</p>
                <p className="font-display text-2xl font-semibold">{money(q.premium)}</p>
              </div>
              <ArrowRight aria-hidden className="mb-2 size-5 text-brand" />
              <div className="text-right">
                <p className="text-xs text-muted-foreground">You get</p>
                <p className="font-display text-2xl font-semibold text-brand">{money(q.payout)}</p>
              </div>
            </div>
            <p className="mt-2 text-xs">
              If SOL ends {yes ? "below" : "at or above"} {dollars(m.strike)}. Otherwise you get
              nothing, and {money(q.premium)} is the most you can lose.
            </p>
          </div>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer py-1 text-xs font-bold text-muted-foreground">
              Price details and payoff
            </summary>
            <dl className="my-2 space-y-1.5">
              {(
                [
                  ["Average price per $1", cents(average!)],
                  ["Profit if you are right", money(q.payout - q.premium)],
                  ["Chance of Yes after your trade", `${percent(p)} to ${percent(q.after)}`],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-bold">{value}</dd>
                </div>
              ))}
            </dl>
            <Payoff side={side} strike={m.strike} premium={q.premium} payout={q.payout} />
          </details>
          {fair !== null && average! > fair + RICH && (
            <p className="mt-4 flex gap-2 rounded-lg bg-bad/10 p-3 text-xs">
              <TriangleAlert className="size-4 shrink-0 text-bad" />
              <span>
                This is expensive. A volatility model puts it near {cents(fair)} per $1, and this
                trade averages {cents(average!)}.
              </span>
            </p>
          )}
        </>
      )}

      <div className="mt-4 space-y-3">
        <TermsCheck />
        {publicKey ? (
          <Button
            size="lg"
            className="w-full"
            variant={yes ? "yesSolid" : "noSolid"}
            disabled={!q || !!blocker || !accepted || region !== "ok" || busy}
            onClick={() =>
              send(`Bought ${yes ? "Yes" : "No"}: ${money(q!.payout)} payout`, [
                floor.computeLimit(300_000),
                floor.buy(publicKey, m, side, q!.premium, Math.floor(q!.payout * (1 - SLIPPAGE))),
              ])
            }
          >
            {busy ? "Buying" : q ? `Buy ${yes ? "Yes" : "No"} for ${money(q.premium)}` : "Buy"}
          </Button>
        ) : (
          <div className="grid [&>button]:w-full">
            <ConnectButton size="lg" />
          </div>
        )}
        {blocker && <p className="text-xs text-bad">{blocker}</p>}
        {publicKey && balance !== undefined && (
          <p className="flex justify-between text-xs text-muted-foreground">
            <span>Balance {money(balance)}</span>
            {held && (
              <span>
                You hold {held.payoutBelow > 0 && `Yes ${money(held.payoutBelow)} `}
                {held.payoutAbove > 0 && `No ${money(held.payoutAbove)}`}
              </span>
            )}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          The payout is fixed when you buy and cannot be sold back. It is not a guaranteed price for
          your SOL. The purchase cancels if you would get over {SLIPPAGE * 100}% less than shown.
        </p>
      </div>
    </Card>
  );
}
