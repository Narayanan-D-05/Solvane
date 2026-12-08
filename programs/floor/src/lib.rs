//! Floor: fixed-payout downside cover on a dynamic pm-AMM, resolved by Pyth.
//!
//! "If SOL ends below $X at time T, I receive $Y." The premium is paid up front,
//! the payout is a fixed number recorded in the buyer's position, resolution is
//! permissionless and oracle-only, and underwriters can lose at most the
//! per-epoch loss budget fixed when their vault was created.

#![allow(unexpected_cfgs, ambiguous_glob_reexports)]
#![allow(
    clippy::diverging_sub_expression,
    clippy::too_many_arguments,
    clippy::assign_op_pattern,
    clippy::manual_range_contains,
    clippy::excessive_precision,
    clippy::unreadable_literal,
    clippy::large_const_arrays,
    clippy::wrong_self_convention
)]

pub mod amm;
pub mod errors;
pub mod instructions;
pub mod oracle;
pub mod pricing;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;
pub use state::*;

declare_id!("4M8pxdvdBuCFUhig7vmLSC28Nf4PHXuxoUWR9WtvhKBU");

#[program]
pub mod floor {
    use super::*;

    /// Create an underwriting vault. Risk parameters are immutable afterwards.
    pub fn init_vault(ctx: Context<InitVault>, vault_id: u64, params: VaultParams) -> Result<()> {
        instructions::admin::init_vault(ctx, vault_id, params)
    }

    /// Update the volatility used to open new markets (bounded).
    pub fn set_sigma(ctx: Context<AdminOnly>, sigma_bps: u32) -> Result<()> {
        instructions::admin::set_sigma(ctx, sigma_bps)
    }

    /// Pause *new* purchases, deposits and markets. Never blocks claims or withdrawals.
    pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> {
        instructions::admin::set_paused(ctx, paused)
    }

    /// Underwriter deposit (between epochs).
    pub fn deposit(ctx: Context<LpFlow>, amount: u64) -> Result<()> {
        instructions::underwrite::deposit(ctx, amount)
    }

    /// Underwriter withdrawal (between epochs). Not affected by pause.
    pub fn withdraw(ctx: Context<LpFlow>, shares: u64) -> Result<()> {
        instructions::underwrite::withdraw(ctx, shares)
    }

    /// Open a "price below strike at expiry" market, funded within the loss
    /// budget and priced from a fresh Pyth update.
    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u64,
        expiry_ts: i64,
        strike: i64,
        allocation: u64,
    ) -> Result<()> {
        instructions::create_market::handler(ctx, market_id, expiry_ts, strike, allocation)
    }

    /// Pay a premium and receive a fixed payout on one side. Atomic.
    pub fn buy(ctx: Context<Buy>, side: Side, amount: u64, min_payout: u64) -> Result<()> {
        instructions::buy::handler(ctx, side, amount, min_payout)
    }

    /// Permissionless time-decay accrual.
    pub fn accrue(ctx: Context<Accrue>) -> Result<()> {
        instructions::resolve::accrue(ctx)
    }

    /// Permissionless resolution with the first Pyth price at or after expiry.
    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        instructions::resolve::resolve(ctx)
    }

    /// Permissionless void when nobody could resolve within the grace period.
    pub fn void_stale(ctx: Context<Accrue>) -> Result<()> {
        instructions::resolve::void_stale(ctx)
    }

    /// Permissionless: pay a position out to its owner and close it.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        instructions::claim::handler(ctx)
    }

    /// Permissionless: sweep the underwriters' share of a finished market back.
    pub fn settle_market(ctx: Context<SettleMarket>) -> Result<()> {
        instructions::settle::handler(ctx)
    }
}
