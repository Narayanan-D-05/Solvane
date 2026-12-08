use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::FloorError;
use crate::pricing;
use crate::state::{Market, Position, Side, Status, Vault};

pub const MIN_PREMIUM: u64 = 100_000; // 0.10 USDC

#[event]
pub struct Bought {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub side: Side,
    pub paid: u64,
    pub fee: u64,
    pub payout: u64,
}

#[derive(Accounts)]
pub struct Buy<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// Read for the pause flag only.
    #[account(address = market.vault)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [Market::TOKEN_SEED, market.key().as_ref()], bump)]
    pub market_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = market.usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + Position::INIT_SPACE,
        seeds = [Position::SEED, market.key().as_ref(), owner.key().as_ref()],
        bump,
    )]
    pub position: Box<Account<'info, Position>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Buy>, side: Side, amount: u64, min_payout: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(!ctx.accounts.vault.paused, FloorError::Paused);
    require!(amount >= MIN_PREMIUM, FloorError::InvalidBudget);

    let market_key = ctx.accounts.market.key();
    let owner_key = ctx.accounts.owner.key();
    let market = &mut ctx.accounts.market;
    require!(market.status == Status::Open, FloorError::MarketNotOpen);
    require!(
        now < market.expiry_ts - market.trading_cutoff_secs as i64,
        FloorError::TradingClosed
    );

    // Fee rounds up, in the underwriters' favour.
    let fee = (amount as u128 * market.fee_bps as u128).div_ceil(10_000) as u64;
    let net = amount - fee;

    pricing::accrue(market, now)?;
    let payout = pricing::swap_in(market, side, net, now)?;
    require!(
        payout >= min_payout && payout > 0,
        FloorError::SlippageExceeded
    );

    market.collected = market
        .collected
        .checked_add(amount)
        .ok_or(FloorError::MathOverflow)?;
    market.fees += fee;
    market.trades = market.trades.saturating_add(1);

    let position = &mut ctx.accounts.position;
    if position.owner == Pubkey::default() {
        position.owner = owner_key;
        position.market = market_key;
        position.bump = ctx.bumps.position;
        market.open_positions += 1;
    }
    position.paid = position
        .paid
        .checked_add(amount)
        .ok_or(FloorError::MathOverflow)?;
    let held = match side {
        Side::Below => {
            market.sold_below = market
                .sold_below
                .checked_add(payout)
                .ok_or(FloorError::MathOverflow)?;
            &mut position.payout_below
        }
        Side::AtOrAbove => {
            market.sold_above = market
                .sold_above
                .checked_add(payout)
                .ok_or(FloorError::MathOverflow)?;
            &mut position.payout_above
        }
    };
    *held = held.checked_add(payout).ok_or(FloorError::MathOverflow)?;
    require!(
        *held <= market.position_cap,
        FloorError::PositionCapExceeded
    );

    pricing::check_solvency(market)?;

    emit!(Bought {
        market: market_key,
        owner: owner_key,
        side,
        paid: amount,
        fee,
        payout,
    });

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.owner_usdc.to_account_info(),
                to: ctx.accounts.market_usdc.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )
}
