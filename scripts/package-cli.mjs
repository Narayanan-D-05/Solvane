/**
 * Build the publishable `floor-sol` package (CLI and MCP server) into dist/npm,
 * and a tarball that npx can run without publishing.
 *
 *   npm run package
 */
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

// The npm name "floor" belongs to someone else.
const NAME = "floor-sol";
const OUT = "dist/npm";
const root = JSON.parse(readFileSync("package.json", "utf8"));
const VERSION = "0.1.0";
const runtime = [
  "@modelcontextprotocol/sdk",
  "@noble/hashes",
  "@solana/spl-token",
  "@solana/web3.js",
  "bs58",
  "buffer",
  "zod",
];

mkdirSync(`${OUT}/bin`, { recursive: true });

const entry = (contents, outfile) =>
  build({
    stdin: { contents, resolveDir: ".", sourcefile: outfile, loader: "ts" },
    outfile: `${OUT}/${outfile}`,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: runtime.flatMap((name) => [name, `${name}/*`]),
    banner: { js: "#!/usr/bin/env node" },
    logLevel: "warning",
  });

await entry(
  `const demo = process.argv.indexOf("--demo");
   if (demo !== -1) {
     process.argv.splice(demo, 1);
     process.env.FLOOR_DEMO = "1";
   }
   await import("./cli/index.ts");`,
  "bin/floor.js",
);
await entry(`await import("./mcp/server.ts");`, "bin/floor-mcp.js");

writeFileSync(
  `${OUT}/package.json`,
  JSON.stringify(
    {
      name: NAME,
      version: VERSION,
      description: "Solvane: fixed-payout SOL price markets, from the terminal and over MCP",
      license: "MIT",
      type: "module",
      engines: { node: ">=22" },
      // `npx floor-sol` runs the bin that matches the package name.
      bin: { [NAME]: "bin/floor.js", floor: "bin/floor.js", "floor-mcp": "bin/floor-mcp.js" },
      files: ["bin", "README.md", "LICENSE"],
      dependencies: Object.fromEntries(runtime.map((n) => [n, root.dependencies[n]])),
    },
    null,
    2,
  ) + "\n",
);
copyFileSync("LICENSE", `${OUT}/LICENSE`);
writeFileSync(
  `${OUT}/README.md`,
  `# floor-sol

Terminal client and MCP server for Solvane, fixed-payout SOL price markets on Solana.
Unaudited software. Not insurance.

**Early preview:** the on-chain program is not yet deployed to devnet or mainnet, so today
these tools only work against a local demo chain built from the source repository.

\`\`\`sh
npx ${NAME} --help
claude mcp add floor -e RPC_URL=<rpc> -e VAULTS=<vault> -- npx -y -p ${NAME} floor-mcp
\`\`\`

Configure with environment variables: \`RPC_URL\`, \`VAULTS\`, \`KEYPAIR\`. For the local demo
chain from the source repository set \`FLOOR_DEMO=1\` and \`FLOOR_HOME=<repository folder>\`.

The MCP server is read-only unless \`FLOOR_ALLOW_TRADING=1\`; each purchase is then limited to
\`FLOOR_MAX_PREMIUM_USDC\` (default 5).
`,
);

execSync(`npm pack --pack-destination .. --loglevel=error`, { cwd: OUT, stdio: "inherit" });
console.log(`built ${OUT} and dist/${NAME}-${VERSION}.tgz`);
