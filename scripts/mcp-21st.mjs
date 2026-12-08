// Starts the 21st.dev MCP proxy with the key from .env.
// Only that one value is read, so nothing else in .env reaches the third-party package.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const file = new URL("../.env", import.meta.url);
let key = process.env.API_KEY_21ST;
if (!key) {
  try {
    key = readFileSync(file, "utf8").match(/^API_KEY_21ST=(.*)$/m)?.[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    // no .env yet
  }
}
if (!key || !/^[\w.-]+$/.test(key)) {
  console.error("Set API_KEY_21ST in the .env file at the project root (key: https://21st.dev/mcp).");
  process.exit(1);
}

// Pinned version. The key goes through the environment, never the command line.
const args = ["-y", "@21st-dev/magic@0.2.3"];
const child = spawn(
  process.platform === "win32" ? "cmd" : "npx",
  process.platform === "win32" ? ["/c", "npx", ...args] : args,
  { stdio: "inherit", env: { ...process.env, API_KEY_21ST: key } },
);
child.on("exit", (code) => process.exit(code ?? 1));
