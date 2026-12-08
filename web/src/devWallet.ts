/**
 * Throwaway wallet for the local demo, so the whole flow can be tested without a
 * browser extension. It exists only when the app points at a loopback RPC.
 */
import { BaseSignerWalletAdapter, WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";

class LocalTestWallet extends BaseSignerWalletAdapter {
  name = "Local test wallet" as WalletName<"Local test wallet">;
  url = "http://localhost";
  icon = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>";
  readyState = WalletReadyState.Installed;
  supportedTransactionVersions = null;
  connecting = false;
  publicKey: Keypair["publicKey"] | null = null;
  private keypair: Keypair;

  constructor(keypair: Keypair) {
    super();
    this.keypair = keypair;
  }

  async connect() {
    this.publicKey = this.keypair.publicKey;
    this.emit("connect", this.publicKey);
  }

  async disconnect() {
    this.publicKey = null;
    this.emit("disconnect");
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if (tx instanceof VersionedTransaction) tx.sign([this.keypair]);
    else (tx as Transaction).partialSign(this.keypair);
    return tx;
  }
}

export function devWallets(rpcUrl: string): LocalTestWallet[] {
  const secret: string | undefined = import.meta.env.VITE_DEV_WALLET;
  const host = new URL(rpcUrl).hostname;
  if (!secret || (host !== "127.0.0.1" && host !== "localhost")) return [];
  return [new LocalTestWallet(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(secret))))];
}
