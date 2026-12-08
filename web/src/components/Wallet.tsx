import { useWallet } from "@solana/wallet-adapter-react";
import { LogOut, Wallet } from "lucide-react";
import { DropdownMenu as Menu } from "radix-ui";
import { short } from "../lib/utils.ts";
import { Button } from "./ui/button.tsx";

const item =
  "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold outline-none data-[highlighted]:bg-muted";

export function ConnectButton({ size = "default" }: { size?: "default" | "lg" }) {
  const { wallets, wallet, publicKey, connecting, select, connect, disconnect } = useWallet();
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button variant={publicKey ? "outline" : "default"} size={size}>
          <Wallet />
          {publicKey ? short(publicKey.toBase58()) : connecting ? "Connecting" : "Connect wallet"}
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-56 rounded-xl border border-border bg-card p-1.5 shadow-xl"
        >
          {publicKey ? (
            <Menu.Item className={item} onSelect={() => disconnect()}>
              <LogOut className="size-4" /> Disconnect
            </Menu.Item>
          ) : wallets.length === 0 ? (
            <p className="max-w-56 px-3 py-2 text-sm text-muted-foreground">
              No Solana wallet found. Install one, then reload.
            </p>
          ) : (
            wallets.map((w) => (
              <Menu.Item
                key={w.adapter.name}
                className={item}
                onSelect={() => {
                  // Selecting a new wallet auto-connects; reselecting needs connect().
                  if (wallet?.adapter.name === w.adapter.name) connect().catch(() => {});
                  else select(w.adapter.name);
                }}
              >
                <img src={w.adapter.icon} alt="" className="size-4" />
                {w.adapter.name}
              </Menu.Item>
            ))
          )}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
