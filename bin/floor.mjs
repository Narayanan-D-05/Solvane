#!/usr/bin/env node
// `floor` command. `floor --demo ...` uses the chain from `npm run demo`.
import { register } from "tsx/esm/api";

const demo = process.argv.indexOf("--demo");
if (demo !== -1) {
  process.argv.splice(demo, 1);
  process.env.FLOOR_DEMO = "1";
}
register();
await import("../cli/index.ts");
