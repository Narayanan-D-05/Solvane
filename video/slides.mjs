// Render the text slides to out/frames/<name>.png. Terminal slides use output captured
// from real runs in out/capture/.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { H, W, page } from "./theme.mjs";

const out = new URL("out/frames/", import.meta.url);
mkdirSync(out, { recursive: true });
const capture = (f) => {
  const p = new URL(`out/capture/${f}`, import.meta.url);
  if (!existsSync(p)) throw new Error(`missing captured output ${f}: run the capture step first`);
  return readFileSync(p, "utf8");
};
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const cards = (items, cols = 3) =>
  `<div class="grid" style="grid-template-columns:repeat(${cols},1fr)">${items
    .map(([h, p, cls = ""]) => `<div class="card"><h3 class="${cls}">${h}</h3><p>${p}</p></div>`)
    .join("")}</div>`;
const points = (items) => `<ul class="points">${items.map((i) => `<li><span>${i}</span></li>`).join("")}</ul>`;

function testsTerminal() {
  const raw = capture("cargo-test.raw.txt").split("\n");
  const pick = raw.filter((l) => /^test (g\d|randomised|dust)/.test(l) || /^test result/.test(l));
  const lines = pick.map((l) =>
    l.startsWith("test result")
      ? `<span class="ok">${esc(l.replace(/; 0 measured.*$/, ""))}</span>`
      : esc(l).replace(/\.\.\. ok$/, '... <span class="ok">ok</span>'),
  );
  const e2e = capture("e2e.txt").trim();
  return `${lines.join("\n")}\n<span class="dim">$ npm run e2e</span>\n<span class="ok">${esc(e2e)}</span>`;
}

function agentsTerminal() {
  const markets = capture("cli-markets.txt").trim().split("\n");
  const quote = JSON.parse(capture("cli-quote.txt"));
  const q = ["condition", "maxLoss", "pricePerDollar", "netIfPaid"]
    .map((k) => `  ${k}: ${JSON.stringify(quote[k])}`)
    .join("\n");
  return `<span class="dim">$ floor markets --demo</span>\n${esc(markets.join("\n"))}\n\n<span class="dim">$ floor quote --demo --market 2 --side yes --payout 25</span>\n${esc(q)}`;
}

const SLIDES = {
  title: () =>
    page(`<div style="margin:auto 0">
      <div class="kicker">Built on Solana</div>
      <h1>Fixed payouts on where <span class="sun">SOL ends.</span></h1>
      <p class="lede">Pick a price and a time. Know what you pay and what you get, before you buy.</p></div>`),

  problem: () =>
    page(`<div class="kicker">The problem</div>
      <h2>Paid in SOL. Rent due in dollars.</h2>
      ${cards(
        [
          ["Friday", "A contributor is paid in SOL."],
          ["The weekend", "SOL can move a lot before the money is spent."],
          ["Monday", "Rent, payroll and bills are due in dollars."],
        ],
        3,
      )}`),

  impact: () =>
    page(`<div class="kicker">Why it matters</div>
      <h2>One bad weekend changes next month.</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr 1fr;align-items:stretch">
        <div class="card"><p>Paid</p><div class="big">$2,000</div><p>in SOL on Friday</p></div>
        <div class="card"><p>SOL falls</p><div class="big bad">15%</div><p>before Monday</p></div>
        <div class="card"><p>Worth</p><div class="big">$1,700</div><p class="bad">$300 short of rent</p></div>
      </div>
      <p class="lede">An illustrative example. There is no simple way to protect just one date.</p>`),

  existing: () =>
    page(`<div class="kicker">What people do today</div>
      <h2>Every option asks too much.</h2>
      ${cards([
        ["Sell straight away", "Gives up any upside, and the timing is rarely the holder's choice."],
        ["Leveraged short", "Margin to manage, and a spike can liquidate it before the drop comes."],
        ["Options", "Powerful but complex. Short-dated ones are often thin or unavailable."],
      ])}`),

  solution: () =>
    page(`<div class="kicker">Solvane</div>
      <h2>One decision. <span class="sun">A known result.</span></h2>
      ${points([
        "What you pay is the most you can lose: no margin, nothing to liquidate",
        "The payout is fixed the moment you buy",
        "The outcome comes from the Pyth price feed, not from a person",
        "Late or unreliable price at expiry? Everyone is refunded",
      ])}`),

  status: () =>
    page(`<div class="kicker">Where it stands</div>
      <h2>Working end to end. Honest about the rest.</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div class="card"><h3 class="good">Built and tested</h3><p>Solana program, web app, command line and an MCP server for AI agents.<br>50 program tests pass, covering every guarantee.<br>End-to-end runs on a local chain.</p></div>
        <div class="card"><h3 class="bad">Not yet</h3><p>Not deployed to devnet or mainnet.<br>Not audited.<br>Backtest: liquidity providers lose money when arbitrage is active.</p></div>
      </div>`),

  close: () =>
    page(`<div style="margin:auto 0"><h1>Solvane</h1>
      <p class="lede" style="font-size:52px;color:var(--fg)">Know what you pay. <span class="sun">Know what you get.</span></p></div>`),

  "tech-title": () =>
    page(
      `<div style="margin:auto 0"><div class="kicker">Technical walkthrough</div>
      <h1>How <span class="sun">Solvane</span> works</h1>
      <p class="lede">Anchor program, pm-AMM pricing, Pyth resolution, TypeScript SDK, web app, CLI and MCP server.</p></div>`,
    ),

  "tech-model": () =>
    page(`<div class="kicker">The market</div>
      <h2>Will SOL be below the strike at the set time?</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div class="card"><h3 class="yes">Yes</h3><p>Pays $1 per unit if the first Pyth price at or after expiry is below the strike.</p></div>
        <div class="card"><h3 class="no">No</h3><p>Pays $1 per unit if it is at or above the strike.</p></div>
      </div>
      <p class="lede">The premium is paid up front, and it is the most a buyer can lose.</p>`),

  "tech-pricing": () =>
    page(`<div class="kicker">Pricing</div>
      <h2>Paradigm's dynamic pm-AMM</h2>
      <div class="grid" style="grid-template-columns:1.1fr 1fr">
        <div class="card">
          <h3>Liquidity decays with time</h3>
          <p style="font:600 44px Sora;color:var(--fg);margin:18px 0">L<sub>eff</sub> = L<sub>0</sub> · √(T − t)</p>
          <p>Keeps the pool's expected loss rate steady up to expiry. Released liquidity goes back to the vault.</p>
        </div>
        <div class="card">
          <h3>Each pool opens</h3>
          <p>at the probability implied by the Pyth price and a bounded volatility setting, fully collateralised, with a fee for liquidity providers.</p>
        </div>
      </div>
      <p class="lede" style="font-size:28px">Math adapted from Mattdgn/pm-amm (MIT), after the paper by Moallemi and Robinson.</p>`),

  "tech-guarantees": () =>
    page(`<div class="kicker">Enforced by the program</div>
      <h2>Six guarantees</h2>
      ${cards(
        [
          ["No liquidation", "Premium paid up front. No margin account exists."],
          ["Fixed payout", "Stored in the position at purchase."],
          ["No admin outcome", "Only the first Pyth update at or after expiry counts."],
          ["Oracle fails safe", "Late or uncertain price: void and full refund."],
          ["Capped vault risk", "Each round's allocations limited by the loss budget."],
          ["Atomic purchase", "Pay and receive, or nothing changes."],
        ],
        3,
      )}`),

  "tech-tests": () =>
    page(`<div class="kicker">Tested against the compiled program</div>
      <h2 style="font-size:52px">50 tests pass</h2>
      <div class="term" style="margin-top:34px;font-size:23px">${testsTerminal()}</div>`),

  "tech-agents": () =>
    page(`<div class="kicker">Terminal and AI agents</div>
      <h2 style="font-size:52px">Same actions, from the terminal or over MCP</h2>
      <div class="term" style="margin-top:30px;font-size:21px">${agentsTerminal()}</div>
      <p class="lede" style="font-size:26px;margin-top:22px">MCP tools: floor_markets, floor_quote, floor_positions, floor_vault, floor_status, floor_buy, floor_claim. Buying is off by default.</p>`),

  "tech-limits": () =>
    page(`<div class="kicker">Known limits</div>
      <h2>What is not done yet</h2>
      ${points([
        "Not deployed to devnet or mainnet",
        "Resolution with a real historical Pyth update still needs testing",
        "Unaudited",
        "The operator chooses strikes and volatility, within program bounds",
        "Backtest: liquidity providers lose money against arbitrage",
      ])}`),

  "tech-close": () =>
    page(`<div style="margin:auto 0"><h1>Solvane</h1>
      <p class="lede" style="font-size:44px;color:var(--fg)">Code, diagrams and tests are in the repository.</p></div>`),
};

const only = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
const tab = await browser.newPage({ viewport: { width: W, height: H } });
for (const [name, html] of Object.entries(SLIDES)) {
  if (only.length && !only.includes(name)) continue;
  await tab.setContent(html());
  await tab.evaluate(() => document.fonts.ready);
  await tab.waitForTimeout(150);
  await tab.screenshot({ path: new URL(`${name}.png`, out).pathname.slice(1) });
  console.log(`slide ${name}`);
}
await browser.close();
