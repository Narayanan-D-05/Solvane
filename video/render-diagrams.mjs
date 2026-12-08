// Render docs/diagrams/*.mmd to 1920x1080 PNG slides with Mermaid (local copy, no CDN).
// The same .mmd files are embedded in the README, so a syntax error fails here first.
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { H, W, page as frame } from "./theme.mjs";

const root = new URL("../", import.meta.url);
const out = new URL("out/frames/", import.meta.url);
mkdirSync(out, { recursive: true });
const mermaid = readFileSync(new URL("node_modules/mermaid/dist/mermaid.min.js", import.meta.url), "utf8");

// The README shows the full sequence; the videos split it in two so text stays readable.
const diagrams = [
  { name: "architecture", title: "Architecture", file: "docs/diagrams/architecture.mmd" },
  { name: "sequence", title: "One market, start to finish", file: "docs/diagrams/sequence.mmd" },
  { name: "sequence-a", title: "Open a market and buy", file: "video/diagrams/sequence-a.mmd" },
  { name: "sequence-b", title: "Expiry, resolution and payout", file: "video/diagrams/sequence-b.mmd" },
];

const browser = await chromium.launch({ channel: "chrome" });
const tab = await browser.newPage({ viewport: { width: W, height: H } });
for (const d of diagrams) {
  const src = readFileSync(new URL(d.file, root), "utf8");
  const html = frame(
    `<div class="kicker">${d.title}</div><div id="d" style="flex:1;display:grid;place-items:center;min-height:0"></div>`,
  );
  await tab.setContent(html);
  await tab.addScriptTag({ content: mermaid });
  const ok = await tab.evaluate(async (code) => {
    // Mermaid measures label widths when it renders, so the font must be ready first.
    await Promise.all(["500 22px Manrope", "600 22px Manrope", "700 30px Sora"].map((f) => document.fonts.load(f)));
    const m = window.mermaid;
    m.initialize({
      startOnLoad: false,
      theme: "base",
      fontFamily: "Manrope, sans-serif",
      themeVariables: {
        darkMode: true,
        background: "#0b0918",
        fontSize: "22px",
        primaryColor: "#221c40",
        primaryTextColor: "#f7f3ff",
        primaryBorderColor: "#ffb454",
        lineColor: "#ada5c9",
        secondaryColor: "#151129",
        tertiaryColor: "#151129",
        clusterBkg: "rgba(21,17,41,0.85)",
        clusterBorder: "rgba(214,200,255,0.25)",
        actorBkg: "#221c40",
        actorBorder: "#ffb454",
        actorTextColor: "#f7f3ff",
        signalColor: "#ada5c9",
        signalTextColor: "#f7f3ff",
        labelBoxBkgColor: "#221c40",
        labelTextColor: "#f7f3ff",
        noteBkgColor: "#3a2a1c",
        noteTextColor: "#ffe2bd",
        noteBorderColor: "#ffb454",
        altBackground: "rgba(255,180,84,0.06)",
        edgeLabelBackground: "#151129",
      },
      sequence: {
        useMaxWidth: true,
        mirrorActors: false,
        messageFontSize: 24,
        actorFontSize: 24,
        noteFontSize: 22,
        messageMargin: 44,
        boxMargin: 12,
      },
      flowchart: { useMaxWidth: true, curve: "basis", padding: 18, nodeSpacing: 40, rankSpacing: 70 },
    });
    const { svg } = await m.render("g", code);
    const host = document.getElementById("d");
    host.innerHTML = svg;
    const el = host.querySelector("svg");
    // Fill the frame: Mermaid sizes to content, so scale to the space available.
    el.removeAttribute("style");
    el.style.maxWidth = "100%";
    el.style.maxHeight = "100%";
    el.style.width = "100%";
    el.style.height = "100%";
    return true;
  }, src);
  if (!ok) throw new Error(`render failed: ${d.name}`);
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: new URL(`${d.name}.png`, out).pathname.slice(1) });
  console.log(`rendered ${d.name}.png`);
}
await browser.close();
