/**
 * Drives the MCP server the way Claude Code does, against `npm run demo`:
 *
 *   npm run test:mcp
 *
 * Starts it from another directory to prove it does not depend on the cwd.
 */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const server = fileURLToPath(new URL("../bin/floor-mcp.mjs", import.meta.url));
const home = fileURLToPath(new URL("../", import.meta.url));
/** `npm run test:mcp -- <tarball>` tests the packaged server through npx. */
const tarball = process.argv[2] ? resolve(process.argv[2]) : null;
const npxArgs = ["-y", "-p", tarball ?? "", "floor-mcp"];
const launch = !tarball
  ? { command: process.execPath, args: [server] }
  : process.platform === "win32"
    ? { command: "cmd", args: ["/c", "npx", ...npxArgs] }
    : { command: "npx", args: npxArgs };

async function start(env: Record<string, string>) {
  const client = new Client({ name: "floor-test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      ...launch,
      cwd: tmpdir(),
      env: {
        ...(process.env as Record<string, string>),
        FLOOR_DEMO: "1",
        FLOOR_HOME: home,
        ...env,
      },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const text = r.content[0].text;
    console.log(`\n${name} ${JSON.stringify(args)}${r.isError ? " (error)" : ""}\n${text.slice(0, 600)}`);
    return { error: !!r.isError, text, json: () => JSON.parse(text) };
  };
  return { client, call };
}

// --- read-only by default ---
const ro = await start({ FLOOR_ALLOW_TRADING: "0" });
const tools = (await ro.client.listTools()).tools.map((t) => t.name).sort();
assert.deepEqual(tools, [
  "floor_buy",
  "floor_claim",
  "floor_markets",
  "floor_positions",
  "floor_quote",
  "floor_status",
  "floor_vault",
]);
assert.equal((await ro.call("floor_status")).json().tradingEnabled, false);
const markets = (await ro.call("floor_markets")).json();
const market = markets.find((m: { tradable: boolean }) => m.tradable);
assert.ok(market, "no tradable market: restart `npm run demo`");
const quote = (await ro.call("floor_quote", { market: market.market, outcome: "yes", payout_usdc: 4 })).json();
assert.ok(quote.payoutUsdc >= 4 && quote.premiumUsdc < 4.2);
const refused = await ro.call("floor_buy", {
  market: market.market,
  outcome: "yes",
  premium_usdc: 1,
  max_premium_usdc: 1,
});
assert.ok(refused.error && refused.text.includes("trading is turned off"));
await ro.client.close();

// --- trading enabled, with a ceiling ---
const rw = await start({ FLOOR_ALLOW_TRADING: "1", FLOOR_MAX_PREMIUM_USDC: "3" });
const before = (await rw.call("floor_status")).json().wallet.usdc;
const over = await rw.call("floor_buy", {
  market: market.market,
  outcome: "no",
  premium_usdc: 10,
  max_premium_usdc: 100,
});
assert.ok(over.error && over.text.includes("above the 3 USDC limit"), "ceiling not enforced");
const bought = (
  await rw.call("floor_buy", {
    market: market.market,
    outcome: "no",
    premium_usdc: 2,
    max_premium_usdc: 2,
  })
).json();
assert.equal(bought.paidUsdc, 2);
assert.ok(bought.position.noPayoutUsdc >= bought.minimumPayoutUsdc);
const after = (await rw.call("floor_status")).json().wallet.usdc;
assert.ok(Math.abs(before - after - 2) < 1e-9, "spent something other than the premium");
assert.ok((await rw.call("floor_positions")).json().length >= 1);
assert.ok((await rw.call("floor_claim", { market: market.market })).error, "claimed an open market");
await rw.call("floor_vault");
await rw.client.close();
console.log("\nMCP TEST PASSED");
