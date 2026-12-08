/**
 * Read-only stand-in for an RPC node, serving the exported fixture accounts so
 * the web app can be previewed without a validator.
 *
 *   npx tsx scripts/mock-rpc.ts
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import bs58 from "bs58";

const fx = JSON.parse(readFileSync("sdk/fixtures/accounts.json", "utf8"));
interface Fixture {
  pubkey: string;
  owner: string;
  lamports: number;
  hex: string;
}
const accounts: Fixture[] = fx.accounts;
const encode = (a: Fixture) => ({
  data: [Buffer.from(a.hex, "hex").toString("base64"), "base64"],
  owner: a.owner,
  lamports: a.lamports,
  executable: false,
  rentEpoch: 0,
  space: a.hex.length / 2,
});

function answer(method: string, params: any[]) {
  const context = { slot: 1 };
  if (method === "getAccountInfo") {
    const a = accounts.find((x) => x.pubkey === params[0]);
    return { context, value: a ? encode(a) : null };
  }
  if (method === "getProgramAccounts") {
    const filters = params[1]?.filters ?? [];
    return accounts
      .filter((a) => a.owner === params[0])
      .filter((a) =>
        filters.every((f: any) => {
          const want = Buffer.from(bs58.decode(f.memcmp.bytes));
          const data = Buffer.from(a.hex, "hex");
          return data.subarray(f.memcmp.offset, f.memcmp.offset + want.length).equals(want);
        }),
      )
      .map((a) => ({ pubkey: a.pubkey, account: encode(a) }));
  }
  throw new Error(`mock RPC does not implement ${method}`);
}

createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  if (req.method !== "POST") return res.end();
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const one = (r: any) => {
      try {
        return { jsonrpc: "2.0", id: r.id, result: answer(r.method, r.params) };
      } catch (e) {
        return { jsonrpc: "2.0", id: r.id, error: { code: -32601, message: (e as Error).message } };
      }
    };
    const parsed = JSON.parse(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)));
  });
}).listen(5197, "127.0.0.1", () =>
  console.log(
    `mock RPC on http://127.0.0.1:5197\nVITE_VAULTS=${fx.vault}\nVITE_PRICE_ACCOUNT=${fx.priceAccount}`,
  ),
);
