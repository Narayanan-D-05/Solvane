//! Underwriter deposits and withdrawals. Both are only open while no market is
//! unsettled, so NAV is exactly the vault's USDC balance: nothing to mark, and
//! no way to exit ahead of a known loss.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::errors::FloorError;
use crate::state::{LpPosition, Vault};

/// Virtual shares/assets neutralise the first-depositor donation attack.
const VIRTUAL: u128 = 1_000;
const MIN_DEPOSIT: u64 = 1_000_000;

#[derive(Accounts)]
pub struct LpFlow<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub vault: Box<Account<'info, Vault>>,
    #[account(mut, seeds = [Vault::TOKEN_SEED, vault.key().as_ref()], bump)]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        token::mint = vault.usdc_mint,
        token::authority = owner,
    )]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + LpPosition::INIT_SPACE,
        seeds = [LpPosition::SEED, vault.key().as_ref(), owner.key().as_ref()],
        bump,
    )]
    pub lp_position: Box<Account<'info, LpPosition>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn deposit(ctx: Context<LpFlow>, amount: u64) -> Result<()> {
    let vault_key = ctx.accounts.vault.key();
    let nav = ctx.accounts.vault_usdc.amount;
    let vault = &mut ctx.accounts.vault;
    require!(!vault.paused, FloorError::Paused);
    require!(vault.open_markets == 0, FloorError::EpochActive);
    require!(amount >= MIN_DEPOSIT, FloorError::InvalidBudget);
    require!(
        nav.checked_add(amount)
            .is_some_and(|v| v <= vault.params.deposit_cap),
        FloorError::DepositCapExceeded
    );
    let shares = (amount as u128 * (vault.total_shares as u128 + VIRTUAL)
        / (nav as u128 + VIRTUAL)) as u64;
    require!(shares > 0, FloorError::InvalidBudget);
    vault.total_shares = vault
        .total_shares
        .checked_add(shares)
        .ok_or(FloorError::MathOverflow)?;

    let lp = &mut ctx.accounts.lp_position;
    lp.owner = ctx.accounts.owner.key();
    lp.vault = vault_key;
    lp.bump = ctx.bumps.lp_position;
    lp.shares = lp
        .shares
        .checked_add(shares)
        .ok_or(FloorError::MathOverflow)?;

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.owner_usdc.to_account_info(),
                to: ctx.accounts.vault_usdc.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
    )
}

/// Deliberately ignores `paused`.
pub fn withdraw(ctx: Context<LpFlow>, shares: u64) -> Result<()> {
    let nav = ctx.accounts.vault_usdc.amount;
    let vault = &mut ctx.accounts.vault;
    let lp = &mut ctx.accounts.lp_position;
    require!(vault.open_markets == 0, FloorError::EpochActive);
    require!(
        shares > 0 && shares <= lp.shares,
        FloorError::InsufficientShares
    );

    let amount = (shares as u128 * (nav as u128 + VIRTUAL)
        / (vault.total_shares as u128 + VIRTUAL)) as u64;
    let amount = amount.min(nav);
    lp.shares -= shares;
    vault.total_shares -= shares;

    let (authority, bump) = (vault.authority, vault.bump);
    let id = vault.vault_id.to_le_bytes();
    let seeds: &[&[u8]] = &[Vault::SEED, authority.as_ref(), &id, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.vault_usdc.to_account_info(),
                to: ctx.accounts.owner_usdc.to_account_info(),
                authority: ctx.accounts.vault.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}
