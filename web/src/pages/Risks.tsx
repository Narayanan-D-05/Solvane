import { PROGRAM_ID } from "../../../sdk/program.ts";
import { CLUSTER } from "../chain.ts";
import { Card, CardTitle, PageTitle } from "../components/ui/misc.tsx";

const SECTIONS = {
  "For buyers": [
    "You can lose the whole amount you pay. That is also the most you can lose.",
    "This is a fixed-payout market. It is not insurance and does not guarantee a price for your SOL.",
    "The outcome depends on one price: the first Pyth SOL/USD update at or after expiry. A drop that recovers before then pays nothing.",
    "Prices come from a pool that moves only when people trade. It can be well above or below a fair estimate.",
    "You cannot sell a position back before expiry.",
    "If the oracle price is late or too uncertain, the market is voided and money is refunded.",
  ],
  "For liquidity providers": [
    "Losses are likely when informed traders reprice the pools. The loss budget caps each epoch, and losses can repeat every epoch.",
    "You can only withdraw between epochs.",
    "The operator chooses strikes, timing and the volatility input within program limits, and could trade against badly priced markets.",
  ],
  "For everyone": [
    "The program has not been audited. Only use money you can afford to lose.",
    "Bugs in the program, Pyth, USDC or Solana could cause loss.",
  ],
};

export function Risks() {
  const link = "font-semibold underline underline-offset-2";
  return (
    <div className="max-w-3xl">
      <PageTitle title="Risks">Read this before you buy or deposit.</PageTitle>
      <div className="space-y-4">
        {Object.entries(SECTIONS).map(([title, items]) => (
          <Card key={title} className="p-5">
            <CardTitle>{title}</CardTitle>
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      <p className="mt-6 break-words text-sm text-muted-foreground">
        Program on {CLUSTER}:{" "}
        <a className={link} href={`https://explorer.solana.com/address/${PROGRAM_ID}?cluster=${CLUSTER}`} target="_blank" rel="noreferrer">
          {PROGRAM_ID.toBase58()}
        </a>
        . Pricing math from{" "}
        <a className={link} href="https://www.paradigm.xyz/2024/11/pm-amm" target="_blank" rel="noreferrer">
          Paradigm’s pm-AMM paper
        </a>{" "}
        via{" "}
        <a className={link} href="https://github.com/Mattdgn/pm-amm" target="_blank" rel="noreferrer">
          Mattdgn/pm-amm
        </a>{" "}
        (MIT).
      </p>
    </div>
  );
}
