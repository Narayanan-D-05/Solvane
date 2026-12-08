// Pitch video. Each scene: what is said, and what is shown while it is said.
// Visual kinds: slide (HTML in slides.mjs), diagram (out/frames/<name>.png), clip (recorded demo).
// Spellings are written for the ear: "pith" is how Pyth is said.
export default {
  title: "Solvane: pitch",
  scenes: [
    {
      id: "p-title",
      visual: { slide: "title" },
      say: "This is Solvane. It lets anyone holding SOL buy a fixed payout if the price ends below a level they choose, at a time they choose.",
    },
    {
      id: "p-problem",
      visual: { slide: "problem" },
      say: "Many people in crypto are paid in SOL but pay their rent in dollars. A contributor paid on Friday, with rent due on Monday, is exposed to every price move in between.",
    },
    {
      id: "p-impact",
      visual: { slide: "impact" },
      say: "The risk is concrete. If SOL falls fifteen percent between payday and rent day, a two thousand dollar payment is suddenly worth three hundred dollars less. And there is no simple way to protect just that one date.",
    },
    {
      id: "p-existing",
      visual: { slide: "existing" },
      say: "Today's options ask too much. Selling straight away gives up any upside. A leveraged short can be liquidated by a spike before the drop ever comes. And options are powerful, but complex, and short-dated ones are often thin or missing.",
    },
    {
      id: "p-solution",
      visual: { slide: "solution" },
      say: "Solvane keeps it to one decision. Pick a price line and a time, and see exactly what you pay and what you get. What you pay is the most you can lose, with no margin and nothing to liquidate. The payout is fixed the moment you buy. The outcome comes from the pith price feed, not from any person. And if that price is late or unreliable, everyone is refunded.",
    },
    {
      id: "p-demo-screen",
      visual: { clip: "trade", from: 0.5 },
      say: "Here is the app on a local test chain. On the left are the price lines for the next settlement, each with its chance. The chart shows SOL with the chosen line across it, and the shaded area is where your side wins.",
    },
    {
      id: "p-demo-buy",
      visual: { clip: "buy", from: 0 },
      say: "I connect a test wallet, choose Yes, and ask for a twenty five dollar payout. The panel says what I pay, what I get, and what happens otherwise. One click, and the position is recorded on chain.",
    },
    {
      id: "p-demo-claim",
      visual: { clip: "claim", from: -1 },
      say: "When the market settles, the result shows up in the portfolio, and the payout is claimed with one more click.",
    },
    {
      id: "p-sequence",
      visual: { diagram: "sequence-a" },
      say: "Under the hood, it is one short sequence. The keeper opens a market from the live pith price, the app quotes it, and a single buy instruction records your fixed payout on chain.",
    },
    {
      id: "p-how",
      visual: { diagram: "architecture" },
      say: "Behind each price line is a pool built on Paradigm's pm A M M design, opened at the price implied by pith, and funded by a vault of liquidity providers. The program caps how much that vault can put at risk in each round.",
    },
    {
      id: "p-status",
      visual: { slide: "status" },
      say: "Solvane is hackathon software. The program, the web app, a command line, and an M C P server for AI agents all work end to end on a local chain, with fifty program tests covering every guarantee. It is not yet on devnet, and it has not been audited. Our own backtest shows liquidity providers lose money when arbitrage traders are active, so that is the next problem we are solving.",
    },
    {
      id: "p-close",
      visual: { slide: "close" },
      say: "Solvane. Know what you pay, and know what you get.",
    },
  ],
};
