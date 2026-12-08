// Technical video. Same format as pitch.mjs.
export default {
  title: "Solvane: technical walkthrough",
  scenes: [
    {
      id: "t-title",
      visual: { slide: "tech-title" },
      say: "This is a technical tour of Solvane: fixed-payout markets on where SOL ends, built on Solana.",
    },
    {
      id: "t-problem",
      visual: { slide: "problem" },
      say: "The problem: people paid in SOL often owe dollars a few days later, and a price drop in between can cost them a real share of the payment.",
    },
    {
      id: "t-existing",
      visual: { slide: "existing" },
      say: "Selling early gives up the upside, a leveraged short can be liquidated, and short-dated options are complex or missing. Solvane offers one fixed payout for one date.",
    },
    {
      id: "t-model",
      visual: { slide: "tech-model" },
      say: "Each market asks one question: will SOL be below a strike at a set time? Yes pays one dollar per unit if it is. No pays if it is not. The buyer pays a premium up front, and that premium is the most they can lose.",
    },
    {
      id: "t-arch",
      visual: { diagram: "architecture" },
      say: "Everything goes through one TypeScript S D K. The web app, the command line, and an M C P server for agents like Claude Code all build the same instructions. An Anchor program holds every dollar: a vault of liquidity providers, one pool per price line, and each buyer's position. A keeper opens, resolves and settles markets, but nothing depends on it: anyone can resolve, settle, or claim.",
    },
    {
      id: "t-seq-a",
      visual: { diagram: "sequence-a" },
      say: "A market starts when the keeper opens it. The program reads the live pith price, prices the pool from that price and the volatility setting, and checks the vault's loss budget. A buyer gets a quote from the S D K, which mirrors the on-chain math, then sends one buy instruction with a minimum payout. The program swaps on the pool, checks it is still fully backed for every outcome, and records a fixed payout.",
    },
    {
      id: "t-seq-b",
      visual: { diagram: "sequence-b" },
      say: "At expiry, the keeper fetches the first pith update at or after that time. The program accepts only that update, so nobody can shop for a better price. If it is late or too uncertain, the market is voided and everyone is refunded. Settlement returns the vault's share, buyers claim, and liquidity providers withdraw between rounds.",
    },
    {
      id: "t-pricing",
      visual: { slide: "tech-pricing" },
      say: "Pricing uses Paradigm's dynamic pm A M M, adapted from an open-source implementation. Liquidity shrinks with the square root of the time left, which keeps the pool's expected loss rate steady as expiry approaches. Each pool opens at the probability implied by the price and volatility, is sized to be fully collateralised, and charges a fee that goes to liquidity providers.",
    },
    {
      id: "t-guarantees",
      visual: { slide: "tech-guarantees" },
      say: "The program enforces six guarantees: no liquidation, a payout fixed at purchase, no person deciding the outcome, refunds when the oracle fails, a hard cap on what liquidity providers can lose in each round, and purchases that either complete or change nothing.",
    },
    {
      id: "t-tests",
      visual: { slide: "tech-tests" },
      say: "Each guarantee has a test that runs against the compiled program. Fifty tests pass, including one hundred and fifty randomised markets that check every claim is paid in full. A separate end to end run drives the command line and the keeper on a local validator.",
    },
    {
      id: "t-demo-screen",
      visual: { clip: "trade", from: 0.5 },
      say: "This is the trading screen against a local test chain, with a made-up price and a bot trading so the charts move. Everything on screen is read from the program's accounts, and the client's quote matches the program to within a tenth of a percent.",
    },
    {
      id: "t-demo-buy",
      visual: { clip: "buy", from: 0 },
      say: "Buying is one transaction. If the price moves before it lands, and the payout would be more than one percent lower, the program rejects it and the app shows the new quote.",
    },
    {
      id: "t-demo-settle",
      visual: { clip: "claim", from: -1 },
      say: "After expiry, the keeper resolves and settles the markets. The buyer claims their payout.",
    },
    {
      id: "t-demo-withdraw",
      visual: { clip: "withdraw", from: -1 },
      say: "And with the round over, the liquidity provider withdraws their share from the vault.",
    },
    {
      id: "t-agents",
      visual: { slide: "tech-agents" },
      say: "The same actions are available from the terminal and to AI agents. The command line tool, still named floor, and the M C P server list markets, quote, and check positions. Buying is off by default, and when an agent is allowed to trade, each purchase has a spending limit.",
    },
    {
      id: "t-limits",
      visual: { slide: "tech-limits" },
      say: "Some honest limits. It is not deployed to devnet yet, and resolving with a real historical pith update still needs testing with an A P I key. It is unaudited. The operator chooses strikes and volatility within program bounds. And the backtest shows liquidity providers losing money when arbitrage is active, so the loss budget limits how fast they lose, not whether they do.",
    },
    {
      id: "t-close",
      visual: { slide: "tech-close" },
      say: "That's Solvane. The code, the diagrams you've seen, and every test are in the repository.",
    },
  ],
};
