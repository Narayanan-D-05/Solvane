use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::errors::FloorError;
use crate::state::{Vault, VaultParams};

pub const MIN_SIGMA_BPS: u32 = 3_000;
pub const MAX_SIGMA_BPS: u32 = 30_000;
pub const MAX_LOSS_BUDGET_BPS: u16 = 2_000;
pub const MIN_FEE_BPS: u16 = 10;
pub const MAX_FEE_BPS: u16 = 500;
pub const MAX_CONF_BPS: u16 = 500;
pub const MIN_CUTOFF_SECS: u32 = 60;
/// Bounded so the gap between epochs cannot be used to stall the vault.
pub const MAX_WITHDRAW_WINDOW_SECS: u32 = 86_400;

#[derive(Accounts)]
#[instruction(vault_id: u64)]
pub struct InitVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + Vault::INIT_SPACE,
        seeds = [Vault::SEED, authority.key().as_ref(), &vault_id.to_le_bytes()],
        bump,
    )]
    pub vault: Box<Account<'info, Vault>>,
    #[account(constraint = usdc_mint.decimals == 6 @ FloorError::InvalidParams)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(
        init,
        payer = authority,
        token::mint = usdc_mint,
        token::authority = vault,
        seeds = [Vault::TOKEN_SEED, vault.key().as_ref()],
        bump,
    )]
    pub vault_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn init_vault(ctx: Context<InitVault>, vault_id: u64, params: VaultParams) -> Result<()> {
    require!(
        params.loss_budget_bps > 0 && params.loss_budget_bps <= MAX_LOSS_BUDGET_BPS,
        FloorError::InvalidParams
    );
    require!(
        (MIN_FEE_BPS..=MAX_FEE_BPS).contains(&params.fee_bps),
        FloorError::InvalidParams
    );
    require!(
        params.max_conf_bps > 0 && params.max_conf_bps <= MAX_CONF_BPS,
        FloorError::InvalidParams
    );
    require!(
        (MIN_SIGMA_BPS..=MAX_SIGMA_BPS).contains(&params.sigma_bps),
        FloorError::InvalidParams
    );
    require!(
        params.deposit_cap > 0 && params.position_cap > 0,
        FloorError::InvalidParams
    );
    require!(
        params.trading_cutoff_secs >= MIN_CUTOFF_SECS,
        FloorError::InvalidParams
    );
    require!(
        params.withdraw_window_secs <= MAX_WITHDRAW_WINDOW_SECS,
        FloorError::InvalidParams
    );

    let vault = &mut ctx.accounts.vault;
    vault.authority = ctx.accounts.authority.key();
    vault.vault_id = vault_id;
    vault.usdc_mint = ctx.accounts.usdc_mint.key();
    vault.params = params;
    vault.bump = ctx.bumps.vault;
    Ok(())
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority @ FloorError::Unauthorized)]
    pub vault: Box<Account<'info, Vault>>,
}

pub fn set_sigma(ctx: Context<AdminOnly>, sigma_bps: u32) -> Result<()> {
    require!(
        (MIN_SIGMA_BPS..=MAX_SIGMA_BPS).contains(&sigma_bps),
        FloorError::InvalidParams
    );
    ctx.accounts.vault.params.sigma_bps = sigma_bps;
    Ok(())
}

pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> {
    ctx.accounts.vault.paused = paused;
    Ok(())
}
