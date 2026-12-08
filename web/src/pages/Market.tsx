/** The panel under the chart: trades, rules and details of the selected market. */
import * as floor from "../../../sdk/program.ts";
import { money } from "../chain.ts";
import { TradeFeed } from "../components/MarketBits.tsx";
import { Card, Skeleton, Stat, Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/misc.tsx";
import type { MarketHistory } from "../lib/history.ts";
import { deadline } from "../lib/market.ts";
import { dollars, short } from "../lib/utils.ts";

export function MarketInfo({ market: m, history }: { market: floor.Market; history?: MarketHistory }) {
  const address = m.address.toBase58();
  return (
    <Card className="p-4">
      <Tabs defaultValue="activity">
        <TabsList aria-label="Market information">
          <TabsTrigger value="activity">Trades</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
        </TabsList>
        <TabsContent value="activity" className="mt-3">
          {history ? <TradeFeed trades={history.trades} limit={8} /> : <Skeleton className="h-24" />}
        </TabsContent>
        <TabsContent value="rules" className="mt-4 max-w-prose space-y-3 text-sm">
          <p>
            <b>Yes</b> pays $1 per unit if the first Pyth SOL/USD price at or after {deadline(m)} is below{" "}
            {dollars(m.strike)}. <b>No</b> pays if it is {dollars(m.strike)} or higher.
          </p>
          <p>
            A drop that recovers before that moment does not count. Trading stops{" "}
            {Math.round(m.tradingCutoffSecs / 60)} minutes before expiry.
          </p>
          <p>
            If that price arrives more than 60 seconds late, or its uncertainty exceeds {m.maxConfBps / 100}%
            of the price, the market is voided and everyone gets their money back. Anyone can void a market
            that stays unresolved for 24 hours.
          </p>
          <p>Anyone can resolve it. No person chooses the outcome.</p>
        </TabsContent>
        <TabsContent value="details" className="mt-4">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat label="Swap fee" value={`${m.feeBps / 100}%`} />
            <Stat label="Opening volatility" value={`${m.sigmaBps / 100}%`} />
            <Stat label="Pool" value={money(m.allocation)} />
            <Stat label="Limit per wallet, per side" value={money(m.positionCap)} />
            <Stat label="Market account" value={short(address)} />
            <Stat label="Program" value={short(floor.PROGRAM_ID.toBase58())} />
          </dl>
        </TabsContent>
      </Tabs>
    </Card>
  );
}
