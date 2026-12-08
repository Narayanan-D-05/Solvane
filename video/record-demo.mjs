// Records the demo clips against `npm run demo` + `npm run web:demo` (or vite on DEMO_URL).
//
//   node record-demo.mjs trade buy        before expiry
//   node record-demo.mjs claim withdraw   after the markets settle
//
// Each clip is its own browser context, so it gets its own video file. Browser storage
// (wallet choice, accepted terms, chosen market) carries over between clips.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const URL_BASE = process.env.DEMO_URL ?? "http://localhost:5190";
const out = new URL("out/clips/", import.meta.url);
mkdirSync(out, { recursive: true });
const statePath = new URL("state.json", out).pathname.slice(1);
const notesPath = new URL("notes.json", out).pathname.slice(1);
const notes = existsSync(notesPath) ? JSON.parse(readFileSync(notesPath, "utf8")) : {};

// Playwright videos have no cursor: draw one, with a ripple on click.
const cursor = () => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText =
      "position:fixed;z-index:2147483647;left:0;top:0;width:22px;height:22px;margin:-3px 0 0 -3px;pointer-events:none;" +
      "background:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M3 2l7 19 2.6-7.6L20 11z' fill='white' stroke='black' stroke-width='1.5' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat;" +
      "transition:transform .08s";
    document.body.appendChild(c);
    addEventListener("mousemove", (e) => (c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`), true);
    addEventListener(
      "mousedown",
      (e) => {
        const r = document.createElement("div");
        r.style.cssText = `position:fixed;z-index:2147483646;pointer-events:none;left:${e.clientX - 20}px;top:${e.clientY - 20}px;width:40px;height:40px;border-radius:50%;border:3px solid #ffb454;opacity:.9;transition:transform .45s ease-out,opacity .45s ease-out`;
        document.body.appendChild(r);
        requestAnimationFrame(() => ((r.style.transform = "scale(1.8)"), (r.style.opacity = "0")));
        setTimeout(() => r.remove(), 500);
      },
      true,
    );
  });
};

const browser = await chromium.launch({ channel: "chrome" });
let mouse = { x: 760, y: 430 };

async function clip(name, run) {
  const ctx = await browser.newContext({
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: 1.25,
    recordVideo: { dir: out.pathname.slice(1), size: { width: 1920, height: 1080 } },
    storageState: existsSync(statePath) ? statePath : undefined,
  });
  const t0 = Date.now();
  await ctx.addInitScript(cursor);
  const page = await ctx.newPage();
  const glide = async (x, y, steps = 28) => {
    await page.mouse.move(x, y, { steps });
    mouse = { x, y };
  };
  const at = async (locator, dx = 0.5, dy = 0.5) => {
    const el = page.locator(locator).first();
    await el.waitFor({ state: "visible", timeout: 30_000 });
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    await glide(b.x + b.width * dx, b.y + b.height * dy);
    return el;
  };
  const click = async (locator) => {
    await at(locator);
    await page.waitForTimeout(250);
    await page.mouse.down();
    await page.mouse.up();
  };
  const mark = () => (Date.now() - t0) / 1000;
  const note = { ready: 0 };
  await page.mouse.move(mouse.x, mouse.y);
  await run({ page, at, click, glide, mark, note });
  await ctx.storageState({ path: statePath });
  await page.waitForTimeout(600);
  const video = page.video();
  await ctx.close();
  const file = new URL(`${name}.webm`, out).pathname.slice(1);
  renameSync(await video.path(), file);
  notes[name] = { ...note, length: mark() };
  writeFileSync(notesPath, JSON.stringify(notes, null, 2));
  console.log(`${name}: ready at ${note.ready.toFixed(2)} s, length ${notes[name].length.toFixed(1)} s`);
}

const CLIPS = {
  // Price lines, chart and the shaded winning zone.
  async trade({ page, at, click, glide, mark, note }) {
    await page.goto(`${URL_BASE}/#markets`);
    await page.locator("svg[aria-label^='SOL price']").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1200);
    note.ready = mark();
    const lines = page.locator("a[href^='#market/']");
    await at("a[href^='#market/'] >> nth=0");
    await page.waitForTimeout(500);
    // Second line from the top: above the demo's settlement price, so Yes will win.
    await click("a[href^='#market/'] >> nth=1");
    note.market = await lines.nth(1).getAttribute("href");
    await page.waitForTimeout(1400);
    const chart = await page.locator("svg[aria-label^='SOL price']").boundingBox();
    for (const f of [0.15, 0.4, 0.65, 0.92]) {
      await glide(chart.x + chart.width * f, chart.y + chart.height * 0.5, 22);
      await page.waitForTimeout(450);
    }
    await click("aside [role=radio] >> nth=1");
    await page.waitForTimeout(1500);
    await click("aside [role=radio] >> nth=0");
    await page.waitForTimeout(1800);
  },

  // Connect the test wallet and buy a $25 Yes payout.
  async buy({ page, at, click, mark, note }) {
    await page.goto(`${URL_BASE}/${notes.trade?.market ?? "#markets"}`);
    await page.locator("svg[aria-label^='SOL price']").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1000);
    note.ready = mark();
    await click("header button:has-text('Connect wallet')");
    await page.waitForTimeout(500);
    await click("[role=menuitem]:has-text('Local test wallet')");
    await page.locator("aside >> text=Balance").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(600);
    await click("aside button:text-is('$25')");
    await page.waitForTimeout(700);
    await at("aside >> text=You get");
    await page.waitForTimeout(1200);
    const terms = page.locator("aside input[type=checkbox]");
    if (!(await terms.isChecked())) await click("aside input[type=checkbox]");
    await page.waitForTimeout(400);
    await click("aside button:has-text('Buy Yes for')");
    await page.locator("text=Bought Yes").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
  },

  // After settlement: the result and the claim.
  async claim({ page, click, mark, note }) {
    await page.goto(`${URL_BASE}/#portfolio`);
    await page.locator("button:has-text('Claim $')").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1200);
    note.ready = mark();
    await click("button:has-text('Claim $')");
    await page.locator("text=You hold no positions").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
  },

  // The liquidity provider takes their share out.
  async withdraw({ page, click, mark, note }) {
    await page.goto(`${URL_BASE}/#liquidity`);
    await page.locator("button:has-text('Withdraw all'):not([disabled])").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1000);
    note.ready = mark();
    await click("button:has-text('Withdraw all')");
    await page.locator("text=Withdrawn").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
  },
};

for (const name of process.argv.slice(2)) {
  if (!CLIPS[name]) throw new Error(`unknown clip ${name}`);
  await clip(name, CLIPS[name]);
}
await browser.close();
