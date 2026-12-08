import { Connection } from "@solana/web3.js";
import { parseBought } from "../sdk/program.ts";
export { send } from "../sdk/node.ts";

export const connection = (url: string) => new Connection(url, "confirmed");

export async function parseLogsFor(c: Connection, signature: string) {
  const tx = await c.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  return parseBought(tx?.meta?.logMessages ?? []);
}
