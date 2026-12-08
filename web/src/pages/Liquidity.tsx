import { useWallet } from "@solana/wallet-adapter-react";
import { Lock, TriangleAlert } from "lucide-react";
import { useState } from "react";
import * as floor from "../../../sdk/program.ts";
import { money, useSend, type Snapshot } from "../chain.ts";
import { TermsCheck, useTerms } from "../components/Terms.tsx";
import { Button } from "../components/ui/button.tsx";
import { Badge, Card, CardTitle, Input, PageTitle, Stat } from "../components/ui/misc.tsx";
import { ConnectButton } from "../components/Wallet.tsx";

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const share = max > 0 ? Math.min(value / max, 1) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      className="h-3 overflow-hidden rounded-full bg-muted"
    >
      <div
        className="sunrise h-full origin-left transition-transform duration-500"
        style={{ transform: `scaleX(${share})` }}
      />
    </div>
  );
}

function VaultPanel({ vault: v, data, refresh }: { vault: floor.Vault; data: Snapshot; refresh: () => void }) {
  const { publicKey } = useWallet();
  const { accepted, region } = useTerms();
  const { busy, send } = useSend(refresh);
  const [amount, setAmount] = useState("");
  const key = v.address.toBase58();
  const idle = data.idle[key] ?? 0;
  const shares = data.shares[key] ?? 0;
  const balance = data.usdc[key];
  // Mirrors the program's virtual-share formula.
  const value = Math.floor((shares * (idle + 1000)) / (v.totalShares + 1000));
  const budget = Math.floor((v.epochStartNav * v.params.lossBudgetBps) / 10_000);
  const open = v.openMarkets > 0;
  const deposit = Math.round(Number(amount) * floor.USDC);
  const result = v.totalReturned - (v.totalAllocated - v.deployed);
  const run = (message: string, ix: ReturnType<typeof floor.deposit>) =>
    send(message, [floor.createAta(publicKey!, v.usdcMint, publicKey!), ix]);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="p-5">
        <CardTitle aside={<Badge tone={open ? "live" : "good"}>{open ? `${v.openMarkets} markets open` : "Between epochs"}</Badge>}>
          Vault {v.vaultId}
        </CardTitle>
        <dl className="grid grid-cols-2 gap-5">
          <Stat label={open ? "Idle USDC" : "Net asset value"} value={money(idle)} />
          <Stat label="At risk in open markets" value={money(v.deployed)} />
          <Stat label="Fees earned, all time" value={money(v.totalFees)} />
          <Stat label="Result of settled markets" value={`${result < 0 ? "−" : "+"}${money(Math.abs(result))}`} />
        </dl>
        <div className="mt-6">
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-sm">
            <span className="font-semibold">Loss budget, epoch {v.epoch}</span>
            <span className="tabular-nums">
              {money(v.epochAllocated)} of {money(budget)}
            </span>
          </div>
          <Bar value={v.epochAllocated} max={budget} label="Loss budget used" />
          <p className="mt-2 text-xs text-muted-foreground">
            The program rejects any market that would put more than {v.params.lossBudgetBps / 100}% of
            the epoch’s starting value at risk.
          </p>
        </div>
        <div className="mt-6">
          <div className="mb-2 flex flex-wrap justify-between gap-2 text-sm">
            <span className="font-semibold">Deposit limit</span>
            <span className="tabular-nums">
              {money(idle + v.deployed)} of {money(v.params.depositCap)}
            </span>
          </div>
          <Bar value={idle + v.deployed} max={v.params.depositCap} label="Deposit limit used" />
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <CardTitle>Your stake</CardTitle>
        {!publicKey ? (
          <div className="grid [&>button]:w-full">
            <ConnectButton />
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-4">
              <Stat label="Value" value={open ? "–" : money(value)} hint={open ? "Known after settlement" : undefined} />
              <Stat label="Shares" value={shares.toLocaleString("en-US", { notation: "compact" })} />
            </dl>
            {open ? (
              <p className="flex gap-2 rounded-lg bg-muted p-3 text-sm">
                <Lock className="size-4 shrink-0" />
                <span>
                  Deposits and withdrawals open once all {v.openMarkets} markets settle. Anyone can
                  settle an expired market, so this does not depend on the operator.
                </span>
              </p>
            ) : (
              <>
                <label className="block text-sm font-semibold">
                  USDC to deposit
                  <Input
                    className="mt-1.5"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  />
                </label>
                {balance !== undefined && <p className="text-xs text-muted-foreground">Balance {money(balance)}</p>}
                <TermsCheck />
                <Button
                  className="w-full"
                  disabled={!accepted || region !== "ok" || v.paused || !(deposit >= floor.USDC) || busy}
                  onClick={() => run("Deposited", floor.deposit(publicKey, v, deposit))}
                >
                  Deposit
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={shares === 0 || busy}
                  onClick={() => run("Withdrawn", floor.withdraw(publicKey, v, shares))}
                >
                  Withdraw all
                </Button>
              </>
            )}
            {v.paused && <p className="text-xs text-bad">Deposits are paused. Withdrawals still work.</p>}
          </>
        )}
      </Card>
    </div>
  );
}

export function Liquidity({ data, refresh }: { data: Snapshot; refresh: () => void }) {
  return (
    <>
      <PageTitle title="Liquidity">
        Supply USDC to the pools that sell these markets, and receive the fees and whatever the pools
        keep.
      </PageTitle>
      <p className="mb-5 flex gap-3 rounded-2xl border border-bad/40 bg-bad/10 p-4 text-sm">
        <TriangleAlert className="size-5 shrink-0 text-bad" />
        <span>
          Expect that you can lose money. In our 90-day backtest, a vault facing price arbitrage lost
          between 15% and 86% depending on its settings. The loss budget limits how fast you lose,
          not whether you lose.
        </span>
      </p>
      <div className="space-y-8">
        {data.vaults.map((v) => (
          <VaultPanel key={v.address.toBase58()} vault={v} data={data} refresh={refresh} />
        ))}
      </div>
    </>
  );
}
