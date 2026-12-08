/**
 * Solvane as an MCP server, so Claude Code (or any MCP client) can use it.
 *
 * Read-only unless FLOOR_ALLOW_TRADING=1. Each purchase is then limited to
 * FLOOR_MAX_PREMIUM_USDC (default 5). Keys never leave this process.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// stdout carries the protocol: anything a library logs must go to stderr.
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);

const trading = () => process.env.FLOOR_ALLOW_TRADING === "1";
const limit = () => {
  const v = Number(process.env.FLOOR_MAX_PREMIUM_USDC || 5);
  if (!(v > 0)) throw new Error("FLOOR_MAX_PREMIUM_USDC must be a positive number");
  return v;
};

/**
 * Loaded on each call, so the server starts even when nothing is configured and
 * picks up a demo chain started later.
 */
async function load() {
  const [node, actions] = await Promise.all([
    import("../sdk/node.ts"),
    import("../sdk/actions.ts"),
  ]);
  return { node, actions, c: node.connection() };
}
type Context = Awaited<ReturnType<typeof load>>;

async function respond(work: (ctx: Context) => Promise<unknown>) {
  try {
    const result = await work(await load());
    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  } catch (e) {
    const err = e as Error & { logs?: string[] };
    const program = err.logs?.join("\n").match(/Error Message: ([^\n]+)/)?.[1];
    const message = /fetch failed|ECONNREFUSED/.test(err.message)
      ? `cannot reach the Solana RPC at ${process.env.RPC_URL}. For the local demo, run \`npm run demo\` in the Solvane folder.`
      : (program ?? err.message);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

function requireTrading() {
  if (!trading()) {
    throw new Error(
      "trading is turned off. The user can enable it by setting FLOOR_ALLOW_TRADING=1 in this server's configuration.",
    );
  }
}

const server = new McpServer(
  { name: "floor", version: "0.1.0" },
  {
    instructions:
      "Solvane sells fixed-payout markets on where SOL ends at a set time. Yes pays if SOL ends below the strike. Quote before buying, show the user the premium (their maximum loss) and payout, and buy only after they approve that specific trade.",
  },
);

const market = z.string().describe("Market address, from floor_markets");
const order = {
  market,
  outcome: z.enum(["yes", "no"]).describe("yes: SOL ends below the strike. no: at or above"),
  payout_usdc: z.number().positive().optional().describe("Payout wanted. Give this or premium_usdc"),
  premium_usdc: z.number().positive().optional().describe("Amount to spend. Give this or payout_usdc"),
};
type OrderArgs = { market: string; outcome: "yes" | "no"; payout_usdc?: number; premium_usdc?: number };
const toOrder = (a: OrderArgs) => ({
  market: a.market,
  outcome: a.outcome,
  payoutUsdc: a.payout_usdc,
  premiumUsdc: a.premium_usdc,
});

const read = { readOnlyHint: true, openWorldHint: true };
const write = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

server.registerTool(
  "floor_status",
  { description: "Network, SOL price, wallet balances and whether trading is enabled.", annotations: read },
  () =>
    respond(async ({ node, actions, c }) => {
      let wallet: unknown;
      try {
        wallet = await actions.walletBalances(c, node.loadKeypair().publicKey);
      } catch (e) {
        wallet = `unavailable: ${(e as Error).message}`;
      }
      return {
        rpc: c.rpcEndpoint,
        demo: process.env.FLOOR_DEMO === "1",
        solPrice: await actions.spotPrice(c),
        wallet,
        tradingEnabled: trading(),
        maxPremiumUsdcPerPurchase: limit(),
      };
    }),
);

server.registerTool(
  "floor_markets",
  {
    description: "List markets with strike, expiry, current chance of Yes and volume.",
    inputSchema: { include_ended: z.boolean().optional() },
    annotations: read,
  },
  ({ include_ended }) => respond(({ actions, c }) => actions.listMarkets(c, include_ended)),
);

server.registerTool(
  "floor_quote",
  {
    description: "Price a purchase without sending anything.",
    inputSchema: order,
    annotations: read,
  },
  (args) => respond(({ actions, c }) => actions.quote(c, toOrder(args))),
);

server.registerTool(
  "floor_positions",
  {
    description: "Open and claimable positions of the configured wallet, or of another address.",
    inputSchema: { owner: z.string().optional() },
    annotations: read,
  },
  ({ owner }) =>
    respond(async ({ node, actions, c }) => {
      const { PublicKey } = await import("@solana/web3.js");
      return actions.positions(c, owner ? new PublicKey(owner) : node.loadKeypair().publicKey);
    }),
);

server.registerTool(
  "floor_vault",
  { description: "Underwriting vault: funds, loss budget used and fees.", annotations: read },
  () => respond(({ actions, c }) => actions.vaultStatus(c)),
);

server.registerTool(
  "floor_buy",
  {
    description:
      "Buy a position with the configured wallet. Spends real funds on a real network and cannot be undone. Call floor_quote first and get the user's approval.",
    inputSchema: {
      ...order,
      max_premium_usdc: z.number().positive().describe("The most the user approved spending"),
    },
    annotations: write,
  },
  (args) =>
    respond(({ node, actions, c }) => {
      requireTrading();
      return actions.buy(c, node.loadKeypair(), {
        ...toOrder(args),
        // The configured ceiling wins over whatever the caller asks for.
        maxPremiumUsdc: Math.min(args.max_premium_usdc, limit()),
      });
    }),
);

server.registerTool(
  "floor_claim",
  {
    description: "Claim a finished position (payout or refund) into the configured wallet.",
    inputSchema: { market },
    annotations: { ...write, destructiveHint: false },
  },
  (args) =>
    respond(({ node, actions, c }) => {
      requireTrading();
      return actions.claim(c, node.loadKeypair(), args.market);
    }),
);

await server.connect(new StdioServerTransport());
