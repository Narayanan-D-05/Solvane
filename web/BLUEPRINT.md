# Floor frontend redesign blueprint

Drafted 8 December 2026 with the advisor model. Status: proposed, nothing built yet.

## Tools: one job each

| Tool | Source | Job | Cost to the app |
|---|---|---|---|
| Hallmark | [Nutlope/hallmark](https://github.com/Nutlope/hallmark), MIT | Runs the process (`audit`, then full `redesign` of app screens). Its non-waivable rules win every conflict | None (agent skill and linter) |
| unslop | [heydamir/unslop](https://github.com/heydamir/unslop), CC BY 4.0 | Visual direction and polish passes. Credit its author in the README | None (agent skill) |
| Astryx | [meta/astryx](https://github.com/meta/astryx), MIT, beta | Component layer only | New runtime dependency; pin exact versions |
| Hairline | [lucasmarkes/hairline](https://github.com/lucasmarkes/hairline), MIT | At most one line illustration, in an empty state | Small, no dependencies |
| 21st.dev MCP | 21st.dev | Component reference only; no pasted blocks | Not connected; needs an API key |

## Direction

- Product: fixed-payout markets on where SOL ends at a set time.
- Character: a calm instrument that states the most you can lose before anything else.
- World: concrete and ink surfaces with one painted floor line.
- Moments: reading the odds, buying, being paid.
- Signature: the SOL price chart with the strike lines drawn across it in the floor yellow.

Brand kept: current surfaces, yellow floor line, Bricolage Grotesque and Public Sans.
Blue for Yes and orange for No stay: they encode data and pass the colour-blindness check.

Rules: one accent; weights 400, 500, 600; borders at low-opacity hairlines; one main chart per
screen; figures as plain numbers; no looping motion.

## Screens (routes and wiring unchanged)

| Screen | Change |
|---|---|
| Markets | Replace the five identical cards with one strike table per expiry: strike, chance, Yes, No, volume, trend. SOL chart with strike lines becomes the main visual |
| Market | Probability chart is the main chart; SOL-against-strike chart merged or demoted; ticket column stays |
| Portfolio | Table of positions; claim total on top; optional Hairline figure when empty |
| Liquidity | Vault figures as plain numbers; loss budget as the one meter |
| Activity | One volume chart, one table of trades |
| Risks | Layout only |

Word for word: terms checkbox, risks text, "not insurance", "not a price guarantee", vault
loss warning.

## Components

Swap the internals of `components/ui/*` to Astryx so page imports do not change: button, badge,
tabs, input, skeleton, menu, toast, table, progress bar, empty state. Theme built with
`defineTheme` from the current tokens, light and dark, driven by the existing theme toggle.
Charts stay hand-built (Astryx charts are pre-release).

## Known failures to fix

- Middle-dot strings in the trade feed ("at 34¢ · 18:20").
- Width transitions on the ladder and loss-budget bars (use `scaleX`).
- `text-white` outside the tokens; weight 700 throughout.
- No `overflow-x: clip` on `html` and `body`.

## Order of work

1. Safety copy or git baseline.
2. Read the unread guidance: Hallmark app-screen rules, unslop signs and tokens, Hairline adopt.
3. Astryx trial: one button in the real build; record bundle growth (today about 327 KB gzipped).
4. Playwright script of the full flow (connect, buy both sides, claim, withdraw), navigating by
   clicks. Run before and after.
5. Before screenshots and Hallmark audit on a demo chain with long expiry
   (`DEMO_MINUTES` must be passed into WSL).
6. Shared components, then Markets, Market, Portfolio, Liquidity, Activity.
7. After screenshots, linter, contrast and keyboard checks, build and tests.

Skills are installed for this project only, and their scripts are read before they run.
