// Shared look for slides and diagrams: the Solvane dark sunrise palette.
export const W = 1920;
export const H = 1080;

export const css = `
@import url("https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;700&family=Sora:wght@500;600;700&display=swap");
:root {
  --bg: #0b0918; --card: #151129; --muted: #221c40; --fg: #f7f3ff; --soft: #ada5c9;
  --line: rgb(214 200 255 / 0.13); --sun: #ffb454; --sun2: #ff6f61; --yes: #22c3e6; --no: #f4609a;
  --good: #5fe0ad; --bad: #ff9a8b;
}
* { box-sizing: border-box; margin: 0; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
body {
  background:
    radial-gradient(90rem 40rem at 50% -16rem, rgb(255 138 90 / 0.22), transparent 62%),
    radial-gradient(60rem 46rem at 108% 30%, rgb(130 88 255 / 0.18), transparent 60%),
    var(--bg);
  color: var(--fg); font-family: Manrope, system-ui, sans-serif; -webkit-font-smoothing: antialiased;
}
.frame { position: absolute; inset: 0; padding: 96px 128px; display: flex; flex-direction: column; }
.brand { position: absolute; left: 128px; bottom: 56px; display: flex; gap: 14px; align-items: center;
  font: 700 26px Sora, sans-serif; color: var(--soft); }
.brand svg { width: 34px; height: 34px; }
.tag { position: absolute; right: 128px; bottom: 60px; font: 600 22px Manrope; color: var(--soft); }
.kicker { font: 700 30px Sora, sans-serif; background: linear-gradient(90deg, var(--sun), var(--sun2));
  -webkit-background-clip: text; color: transparent; margin-bottom: 22px; }
h1 { font: 700 88px/1.08 Sora, sans-serif; letter-spacing: -0.02em; max-width: 1500px; }
h2 { font: 700 64px/1.12 Sora, sans-serif; letter-spacing: -0.015em; max-width: 1560px; }
.sun { background: linear-gradient(90deg, var(--sun), var(--sun2)); -webkit-background-clip: text; color: transparent; }
.lede { font: 500 38px/1.45 Manrope; color: var(--soft); max-width: 1400px; margin-top: 34px; }
.grid { display: grid; gap: 34px; margin-top: 64px; }
.card { background: linear-gradient(180deg, rgb(255 255 255 / 0.04), transparent 9rem), var(--card);
  border: 1px solid var(--line); border-radius: 30px; padding: 40px 44px; }
.card h3 { font: 700 38px Sora; margin-bottom: 16px; }
.card p { font: 500 30px/1.45 Manrope; color: var(--soft); }
.big { font: 700 74px Sora; }
.yes { color: var(--yes); } .no { color: var(--no); } .bad { color: var(--bad); } .good { color: var(--good); }
ul.points { margin-top: 48px; padding: 0; list-style: none; display: grid; gap: 30px; }
ul.points li { font: 600 40px/1.35 Manrope; display: flex; gap: 26px; align-items: baseline; }
ul.points li::before { content: ""; flex: none; width: 16px; height: 16px; border-radius: 50%;
  background: linear-gradient(135deg, var(--sun), var(--sun2)); transform: translateY(-4px); }
.term { background: #07060f; border: 1px solid var(--line); border-radius: 24px; padding: 34px 40px;
  font: 500 25px/1.5 "Cascadia Mono", Consolas, monospace; color: #e7e1ff; white-space: pre; overflow: hidden; }
.term .ok { color: var(--good); } .term .dim { color: var(--soft); }
`;

export const logo = `<svg viewBox="0 0 32 32"><defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#ffb454"/><stop offset="1" stop-color="#ff6f61"/></linearGradient></defs>
<path d="M5 20a11 11 0 0 1 22 0z" fill="url(#s)"/><path d="M3 25h26" stroke="url(#s)" stroke-width="3" stroke-linecap="round"/></svg>`;

export const page = (body, { tag = "" } = {}) => `<!doctype html><html><head><meta charset="utf-8">
<style>${css}</style></head><body><div class="frame">${body}</div>
<div class="brand">${logo}Solvane</div>${tag ? `<div class="tag">${tag}</div>` : ""}</body></html>`;
