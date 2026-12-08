use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::FloorError;
use crate::state::{Market, Position, Status};

#[event]
pub struct Claimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

/// Anyone may submit; funds and rent can only go to the position's owner.
#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [Market::TOKEN_SEED, market.key().as_ref()], bump)]
    pub market_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: bound to the position by `has_one`; only receives rent.
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    #[account(
        mut,
        close = owner,
        has_one = owner,
        has_one = market,
        seeds = [Position::SEED, market.key().as_ref(), owner.key().as_ref()],
        bump = position.bump,
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(mut, token::mint = market.usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<Claim>) -> Result<()> {
    let position = &ctx.accounts.position;
    let amount = match ctx.accounts.market.status {
        Status::Open => return err!(FloorError::MarketStillOpen),
        Status::ResolvedBelow => position.payout_below,
        Status::ResolvedAtOrAbove => position.payout_above,
        Status::Void => position.paid,
    };

    let market_key = ctx.accounts.market.key();
    let market = &mut ctx.accounts.market;
    market.open_positions = market.open_positions.saturating_sub(1);

    emit!(Claimed {
        market: market_key,
        owner: ctx.accounts.owner.key(),
        amount,
    });

    if amount == 0 {
        return Ok(());
    }
    let (vault, bump) = (market.vault, market.bump);
    let id = market.market_id.to_le_bytes();
    let seeds: &[&[u8]] = &[Market::SEED, vault.as_ref(), &id, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.market_usdc.to_account_info(),
                to: ctx.accounts.owner_usdc.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}
