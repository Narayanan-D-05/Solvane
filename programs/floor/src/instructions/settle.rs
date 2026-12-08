use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};
use fixed::types::I80F48;

use crate::errors::FloorError;
use crate::state::{Market, Status, Vault};

#[event]
pub struct Settled {
    pub market: Pubkey,
    pub allocation: u64,
    pub returned: u64,
    pub fees: u64,
}

#[derive(Accounts)]
pub struct SettleMarket<'info> {
    #[account(mut)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [Vault::TOKEN_SEED, vault.key().as_ref()], bump)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, has_one = vault)]
    pub market: Box<Account<'info, Market>>,
    #[account(mut, seeds = [Market::TOKEN_SEED, market.key().as_ref()], bump)]
    pub market_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<SettleMarket>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market_key = ctx.accounts.market.key();
    let available = ctx.accounts.market_usdc.amount;
    let market = &mut ctx.accounts.market;
    require!(!market.settled, FloorError::AlreadySettled);

    // Underwriters' claim is fixed by the outcome, independent of who has claimed.
    let (amount, fees) = match market.status {
        Status::Open => return err!(FloorError::MarketStillOpen),
        Status::ResolvedBelow => (floor_u64(market.lp_below) + market.fees, market.fees),
        Status::ResolvedAtOrAbove => (floor_u64(market.lp_above) + market.fees, market.fees),
        // Void: premiums (fees included) go back to buyers, principal to underwriters.
        Status::Void => (market.allocation, 0),
    };
    let amount = amount.min(available);
    market.settled = true;
    let allocation = market.allocation;
    let volume = if market.status == Status::Void {
        0
    } else {
        market.collected
    };

    let vault = &mut ctx.accounts.vault;
    vault.deployed -= allocation;
    vault.open_markets -= 1;
    if vault.open_markets == 0 {
        vault.last_epoch_end_ts = now;
    }
    vault.total_returned = vault.total_returned.saturating_add(amount);
    vault.total_fees = vault.total_fees.saturating_add(fees);
    vault.total_volume = vault.total_volume.saturating_add(volume);

    emit!(Settled {
        market: market_key,
        allocation,
        returned: amount,
        fees,
    });

    let (vault_key, bump) = (market.vault, market.bump);
    let id = market.market_id.to_le_bytes();
    let seeds: &[&[u8]] = &[Market::SEED, vault_key.as_ref(), &id, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.market_usdc.to_account_info(),
                to: ctx.accounts.vault_usdc.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}

fn floor_u64(bits: i128) -> u64 {
    Market::fx(bits).max(I80F48::ZERO).to_num::<u64>()
}
