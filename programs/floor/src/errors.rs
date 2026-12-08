use anchor_lang::prelude::*;

#[error_code]
pub enum FloorError {
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Invalid price")]
    InvalidPrice,
    #[msg("Invalid duration")]
    InvalidDuration,
    #[msg("Invalid budget or amount")]
    InvalidBudget,
    #[msg("Vault parameter out of bounds")]
    InvalidParams,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Paused: new purchases, deposits and markets are disabled")]
    Paused,
    #[msg("Deposit cap exceeded")]
    DepositCapExceeded,
    #[msg("Deposits and withdrawals open only between epochs")]
    EpochActive,
    #[msg("Withdrawal window after settlement is still open")]
    WithdrawWindow,
    #[msg("Allocation exceeds the per-epoch loss budget")]
    LossBudgetExceeded,
    #[msg("Insufficient shares")]
    InsufficientShares,
    #[msg("Market is not open")]
    MarketNotOpen,
    #[msg("Market is still open")]
    MarketStillOpen,
    #[msg("Trading is closed for this market")]
    TradingClosed,
    #[msg("Market has not expired")]
    NotExpired,
    #[msg("Void grace period has not elapsed")]
    GraceNotElapsed,
    #[msg("Market already settled")]
    AlreadySettled,
    #[msg("Strike is too far from spot for this expiry")]
    StrikeOutOfRange,
    #[msg("Trade would move the price outside the allowed range")]
    PriceOutOfRange,
    #[msg("Payout below minimum")]
    SlippageExceeded,
    #[msg("Position cap exceeded")]
    PositionCapExceeded,
    #[msg("Solvency invariant violated")]
    Insolvent,
    #[msg("Invalid Pyth price account")]
    InvalidOracleAccount,
    #[msg("Pyth feed does not match the vault")]
    FeedMismatch,
    #[msg("Pyth update is not the first one at or after expiry")]
    WrongPriceUpdate,
    #[msg("Pyth price is stale")]
    StalePrice,
    #[msg("Pyth confidence interval too wide")]
    WideConfidence,
}
