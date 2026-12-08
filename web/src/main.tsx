import "./polyfill.ts";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { RPC_URL } from "./chain.ts";
import { devWallets } from "./devWallet.ts";
import "./styles.css";

const extraWallets = devWallets(RPC_URL);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      {/* Wallet Standard wallets (Phantom, Solflare, Backpack) register themselves. */}
      <WalletProvider wallets={extraWallets} autoConnect>
        <App />
      </WalletProvider>
    </ConnectionProvider>
  </StrictMode>,
);
