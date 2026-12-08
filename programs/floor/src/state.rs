use anchor_lang::prelude::*;
use fixed::types::I80F48;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum Side {
    /// Pays 1 USDC per unit if the price ends strictly below the strike (the cover).
    Below,
    /// Pays 1 USDC per unit if the price ends at or above the strike.
    AtOrAbove,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq, InitSpace)]
pub enum Status {
    Open,
    ResolvedBelow,
    ResolvedAtOrAbove,
    Void,
}

/// Chosen at vault creation. Everything except `sigma_bps` is immutable.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, InitSpace)]
pub struct VaultParams {
    /// Pyth price feed id (SOL/USD).
    pub feed_id: [u8; 32],
    /// Share of the epoch-start NAV that underwriters can lose per epoch.
    pub loss_budget_bps: u16,
    /// Swap fee paid by buyers, accrues to underwriters.
    pub fee_bps: u16,
    /// Maximum Pyth confidence interval as a fraction of price.
    pub max_conf_bps: u16,
    /// Annualised volatility used to open markets.
    pub sigma_bps: u32,
    /// Maximum vault NAV accepted through deposits (USDC base units).
    pub deposit_cap: u64,
    /// Maximum payout per position and side (USDC base units).
    pub position_cap: u64,
    /// Purchases stop this many seconds before expiry.
    pub trading_cutoff_secs: u32,
    /// Minimum gap after an epoch ends before the next one may start.
    pub withdraw_window_secs: u32,
}

/// PDA: [b"vault", authority, vault_id]
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub authority: Pubkey,
    pub vault_id: u64,
    pub usdc_mint: Pubkey,
    pub params: VaultParams,
    pub total_shares: u64,
    /// Principal currently allocated to unsettled markets.
    pub deployed: u64,
    pub open_markets: u32,
    pub epoch: u64,
    pub epoch_start_nav: u64,
    pub epoch_allocated: u64,
    pub last_epoch_end_ts: i64,
    pub paused: bool,
    // Lifetime stats
    pub total_allocated: u64,
    pub total_returned: u64,
    pub total_fees: u64,
    pub total_volume: u64,
    pub bump: u8,
}

impl Vault {
    pub const SEED: &'static [u8] = b"vault";
    pub const TOKEN_SEED: &'static [u8] = b"vault_usdc";

    /// Most that may be allocated, and therefore lost, in the current epoch.
    pub fn epoch_budget(&self) -> u64 {
        (self.epoch_start_nav as u128 * self.params.loss_budget_bps as u128 / 10_000) as u64
    }
}

/// Underwriter shares. PDA: [b"lp", vault, owner]
#[account]
#[derive(InitSpace)]
pub struct LpPosition {
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub shares: u64,
    pub bump: u8,
}

impl LpPosition {
    pub const SEED: &'static [u8] = b"lp";
}

/// PDA: [b"market", vault, market_id]
///
/// Fixed-point fields are I80F48 bits, denominated in USDC base units.
/// Solvency invariant while open, for each side s:
///   sold[s] + lp[s] + reserve[s] <= allocation + collected - fees
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub vault: Pubkey,
    pub market_id: u64,
    pub usdc_mint: Pubkey,
    pub feed_id: [u8; 32],
    pub created_ts: i64,
    pub expiry_ts: i64,
    /// Strike in Pyth units (price * 10^8).
    pub strike: i64,
    /// Underwriter principal: the most underwriters can lose on this market.
    pub allocation: u64,
    pub fee_bps: u16,
    pub max_conf_bps: u16,
    pub trading_cutoff_secs: u32,
    pub position_cap: u64,
    pub sigma_bps: u32,

    pub l_zero: i128,
    pub reserve_below: i128,
    pub reserve_above: i128,
    /// Residuals released to underwriters by time decay.
    pub lp_below: i128,
    pub lp_above: i128,
    pub last_accrual_ts: i64,

    /// Payout units sold to buyers.
    pub sold_below: u64,
    pub sold_above: u64,
    /// Gross premiums collected, fees included.
    pub collected: u64,
    pub fees: u64,

    pub status: Status,
    pub settled: bool,
    pub resolved_price: i64,
    pub resolved_publish_ts: i64,
    pub trades: u32,
    pub open_positions: u32,
    pub bump: u8,
}

impl Market {
    pub const SEED: &'static [u8] = b"market";
    pub const TOKEN_SEED: &'static [u8] = b"market_usdc";

    pub fn fx(bits: i128) -> I80F48 {
        I80F48::from_bits(bits)
    }
}

/// A buyer's cover. PDA: [b"position", market, owner]
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub owner: Pubkey,
    pub market: Pubkey,
    pub payout_below: u64,
    pub payout_above: u64,
    /// Gross premium paid; refunded in full if the market is voided.
    pub paid: u64,
    pub bump: u8,
}

impl Position {
    pub const SEED: &'static [u8] = b"position";
}
