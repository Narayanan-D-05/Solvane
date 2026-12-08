use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::errors::FloorError;
use crate::oracle;
use crate::pricing;
use crate::state::{Market, Status, Vault};

pub const MIN_DURATION_SECS: i64 = 600;
pub const MAX_DURATION_SECS: i64 = 8 * 86_400;
pub const MIN_ALLOCATION: u64 = 1_000_000;
/// The opening price may be at most this old.
pub const MAX_OPEN_PRICE_AGE_SECS: i64 = 120;

#[event]
pub struct MarketCreated {
    pub market: Pubkey,
    pub vault: Pubkey,
    pub epoch: u64,
    pub expiry_ts: i64,
    pub strike: i64,
    pub spot: i64,
    pub sigma_bps: u32,
    pub allocation: u64,
    pub epoch_allocated: u64,
    pub epoch_budget: u64,
}

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ FloorError::Unauthorized, has_one = usdc_mint)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [Vault::TOKEN_SEED, vault.key().as_ref()], bump)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = authority,
        space = 8 + Market::INIT_SPACE,
        seeds = [Market::SEED, vault.key().as_ref(), &market_id.to_le_bytes()],
        bump,
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(
        init,
        payer = authority,
        token::mint = usdc_mint,
        token::authority = market,
        seeds = [Market::TOKEN_SEED, market.key().as_ref()],
        bump,
    )]
    pub market_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: owner, discriminator, verification level and feed are checked in `oracle::read_price`.
    pub price_update: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<CreateMarket>,
    market_id: u64,
    expiry_ts: i64,
    strike: i64,
    allocation: u64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let vault_key = ctx.accounts.vault.key();
    let idle = ctx.accounts.vault_usdc.amount;
    let vault = &mut ctx.accounts.vault;
    require!(!vault.paused, FloorError::Paused);

    let tau = expiry_ts.saturating_sub(now);
    require!(
        (MIN_DURATION_SECS..=MAX_DURATION_SECS).contains(&tau)
            && tau > vault.params.trading_cutoff_secs as i64,
        FloorError::InvalidDuration
    );
    require!(allocation >= MIN_ALLOCATION, FloorError::InvalidBudget);

    // --- Loss budget: the underwriter guarantee ---
    // An epoch starts with the first market opened while none are outstanding.
    // Allocations within it are cumulative: settling does not free budget.
    if vault.open_markets == 0 {
        if vault.epoch > 0 {
            require!(
                now >= vault.last_epoch_end_ts + vault.params.withdraw_window_secs as i64,
                FloorError::WithdrawWindow
            );
        }
        vault.epoch += 1;
        vault.epoch_start_nav = idle;
        vault.epoch_allocated = 0;
    }
    let epoch_allocated = vault
        .epoch_allocated
        .checked_add(allocation)
        .ok_or(FloorError::MathOverflow)?;
    require!(
        epoch_allocated <= vault.epoch_budget(),
        FloorError::LossBudgetExceeded
    );
    vault.epoch_allocated = epoch_allocated;
    vault.deployed += allocation;
    vault.open_markets += 1;
    vault.total_allocated = vault.total_allocated.saturating_add(allocation);

    // --- Opening price from Pyth, not from the keeper ---
    let msg = oracle::read_price(&ctx.accounts.price_update, &vault.params.feed_id)?;
    require!(
        msg.publish_time >= now - MAX_OPEN_PRICE_AGE_SECS,
        FloorError::StalePrice
    );
    require!(
        msg.is_confident(vault.params.max_conf_bps),
        FloorError::WideConfidence
    );
    let p = pricing::opening_probability(msg.price, strike, vault.params.sigma_bps, tau)?;
    let pool = pricing::open_pool(allocation, p, tau)?;

    ctx.accounts.market.set_inner(Market {
        vault: vault_key,
        market_id,
        usdc_mint: vault.usdc_mint,
        feed_id: vault.params.feed_id,
        created_ts: now,
        expiry_ts,
        strike,
        allocation,
        fee_bps: vault.params.fee_bps,
        max_conf_bps: vault.params.max_conf_bps,
        trading_cutoff_secs: vault.params.trading_cutoff_secs,
        position_cap: vault.params.position_cap,
        sigma_bps: vault.params.sigma_bps,
        l_zero: pool.l_zero.to_bits(),
        reserve_below: pool.reserve_below.to_bits(),
        reserve_above: pool.reserve_above.to_bits(),
        lp_below: pool.lp_below.to_bits(),
        lp_above: pool.lp_above.to_bits(),
        last_accrual_ts: now,
        sold_below: 0,
        sold_above: 0,
        collected: 0,
        fees: 0,
        status: Status::Open,
        settled: false,
        resolved_price: 0,
        resolved_publish_ts: 0,
        trades: 0,
        open_positions: 0,
        bump: ctx.bumps.market,
    });
    pricing::check_solvency(&ctx.accounts.market)?;

    emit!(MarketCreated {
        market: ctx.accounts.market.key(),
        vault: vault_key,
        epoch: vault.epoch,
        expiry_ts,
        strike,
        spot: msg.price,
        sigma_bps: vault.params.sigma_bps,
        allocation,
        epoch_allocated,
        epoch_budget: vault.epoch_budget(),
    });

    let (authority, bump) = (vault.authority, vault.bump);
    let id = vault.vault_id.to_le_bytes();
    let seeds: &[&[u8]] = &[Vault::SEED, authority.as_ref(), &id, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.vault_usdc.to_account_info(),
                to: ctx.accounts.market_usdc.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[seeds],
        ),
        allocation,
    )
}
