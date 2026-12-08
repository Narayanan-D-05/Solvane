/**
 * Front page: what Solvane is, why it exists, how it works, then into the app.
 * Section links scroll in place, because the hash is used for app routes.
 */
import { ArrowRight, ChartLine, CircleDollarSign, Landmark, ShieldCheck, Sunrise, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button.tsx";

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

function Section({ id, kicker, title, children }: { id: string; kicker: string; title: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 py-16 sm:py-24">
      <p className="mb-3 bg-gradient-to-r from-brand to-brand-2 bg-clip-text font-display text-sm font-bold text-transparent">
        {kicker}
      </p>
      <h2 className="max-w-3xl font-display text-3xl font-semibold leading-tight sm:text-5xl">{title}</h2>
      <div className="mt-10">{children}</div>
    </section>
  );
}

const EXISTING = [
  {
    icon: CircleDollarSign,
    title: "Sell straight away",
    body: "Safe from a drop, but it gives up any upside, and the timing is rarely your choice.",
  },
  {
    icon: TriangleAlert,
    title: "Open a leveraged short",
    body: "Margin to watch, funding to pay, and one spike can liquidate it before the drop ever comes.",
  },
  {
    icon: ChartLine,
    title: "Buy options",
    body: "Powerful but complex. Short-dated ones on SOL are often thin or not offered at all.",
  },
];

const PROMISES = [
  ["What you pay is the most you can lose", "No margin account, nothing that can be liquidated."],
  ["The payout is fixed when you buy", "Recorded in your position on chain. It never changes afterwards."],
  ["No person decides the outcome", "Only the first Pyth SOL/USD price at or after the deadline counts."],
  ["A bad price means a refund", "If that price is late or too uncertain, everyone gets their money back."],
];

const STEPS = [
  ["Pick a price and a time", "Choose a price line, such as SOL below $58 at Friday 18:00 UTC. Each line shows its chance."],
  ["Choose Yes or No, and a payout", "Yes pays if SOL ends below the line, No if it ends at or above. Enter the payout you want."],
  ["See the deal, then buy", "The panel shows what you pay and what you get. One transaction, and it is done."],
  ["Pyth settles it, you claim", "At the deadline the market resolves from Pyth's price. Winners claim $1 for every $1 of payout."],
];

export function Landing() {
  return (
    <div className="mx-auto max-w-6xl px-4">
      <section className="grid items-center gap-12 pt-12 pb-16 sm:pt-20 xl:grid-cols-[1.05fr_1fr] lg:pb-24">
        <div>
          <p className="mb-5 inline-flex items-center gap-2 rounded-full bg-muted/70 px-3 py-1 text-xs font-bold text-muted-foreground ring-1 ring-inset ring-border">
            <Sunrise className="size-4 text-brand" /> Fixed-payout markets on Solana
          </p>
          <h1 className="font-display text-4xl leading-[1.08] font-semibold tracking-tight sm:text-5xl xl:text-[3.3rem]">
            <span className="block">Know what you pay.</span>
            <span className="block bg-gradient-to-r from-brand to-brand-2 bg-clip-text text-transparent">
              Know what you get.
            </span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted-foreground">
            Pick a price for SOL and a time. If SOL ends below it, you receive a fixed payout in USDC. What you
            pay up front is the most you can lose.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <a href="#markets">
                Open the app <ArrowRight />
              </a>
            </Button>
            <Button variant="outline" size="lg" onClick={() => jump("how")}>
              How it works
            </Button>
          </div>
        </div>
        <figure className="relative m-0">
          <div
            aria-hidden
            className="absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-br from-brand/25 via-brand-2/10 to-transparent blur-2xl"
          />
          <img
            src="/preview.webp"
            width={1440}
            height={810}
            alt="The Solvane trading screen: price lines on the left, SOL chart with the chosen line, and an order panel showing you pay $18.34 to get $25.00."
            className="w-full rounded-2xl border border-border shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9)]"
          />
          <figcaption className="mt-3 text-xs text-muted-foreground">
            The trading screen on a local test chain, with a made-up price.
          </figcaption>
        </figure>
      </section>

      <Section id="problem" kicker="The problem" title="Paid in SOL. Rent due in dollars.">
        <div className="grid gap-4 md:grid-cols-3">
          {[
            ["Friday", "A freelancer or DAO contributor is paid in SOL."],
            ["The weekend", "The price can move a lot before that money is spent."],
            ["Monday", "Rent, payroll and bills are due in dollars."],
          ].map(([when, what]) => (
            <div key={when} className="panel p-6">
              <p className="font-display text-xl font-semibold text-brand">{when}</p>
              <p className="mt-2 text-muted-foreground">{what}</p>
            </div>
          ))}
        </div>
        <p className="panel mt-4 p-6 text-lg">
          For example, if SOL falls 15% between payday and rent day, a $2,000 payment is suddenly worth{" "}
          <b className="text-bad">$300 less</b>. And there is no simple way to protect just that one date.
        </p>
      </Section>

      <Section id="existing" kicker="What people do today" title="Every option asks too much.">
        <div className="grid gap-4 md:grid-cols-3">
          {EXISTING.map(({ icon: Icon, title, body }) => (
            <div key={title} className="panel p-6">
              <Icon className="size-6 text-muted-foreground" aria-hidden />
              <h3 className="mt-4 font-display text-xl font-semibold">{title}</h3>
              <p className="mt-2 text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="solution"
        kicker="Our solution"
        title={
          <>
            One decision.{" "}
            <span className="bg-gradient-to-r from-brand to-brand-2 bg-clip-text text-transparent">
              A known result.
            </span>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {PROMISES.map(([title, body]) => (
            <div key={title} className="panel flex gap-4 p-6">
              <ShieldCheck className="mt-0.5 size-6 shrink-0 text-good" aria-hidden />
              <div>
                <h3 className="font-display text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-muted-foreground">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section id="how" kicker="How it works" title="Four steps, start to finish.">
        <ol className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([title, body], i) => (
            <li key={title} className="panel p-6">
              <span className="sunrise grid size-10 place-items-center rounded-full font-display text-lg font-bold">
                {i + 1}
              </span>
              <h3 className="mt-4 font-display text-lg font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
        <div className="panel mt-4 flex flex-col gap-3 p-6 sm:flex-row sm:items-center">
          <Landmark className="size-6 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">
            Behind every price line is a pool priced with Paradigm's pm-AMM and funded by a vault of liquidity
            providers. The program caps how much that vault can put at risk in each round.
          </p>
        </div>
      </Section>

      <section className="panel relative mb-16 overflow-hidden px-6 py-14 text-center sm:px-12">
        <div
          aria-hidden
          className="absolute inset-x-0 -top-24 -z-10 mx-auto h-48 w-2/3 rounded-full bg-brand-2/25 blur-3xl"
        />
        <h2 className="font-display text-3xl font-semibold sm:text-4xl">See it for yourself</h2>
        <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
          Solvane is hackathon software on a test network. It is unaudited, and it is not insurance or a price
          guarantee.
        </p>
        <Button asChild size="lg" className="mt-8">
          <a href="#markets">
            Open the app <ArrowRight />
          </a>
        </Button>
      </section>
    </div>
  );
}
