//! Resolution. No instruction here takes an authority: the outcome is a function
//! of the Pyth update alone, and only one update qualifies per market.

use anchor_lang::prelude::*;

use crate::errors::FloorError;
use crate::oracle;
use crate::pricing;
use crate::state::{Market, Status};

/// The first price after expiry must arrive within this delay, else void.
pub const MAX_RESOLVE_DELAY_SECS: i64 = 60;
/// If nobody resolves for this long, anyone may void and refund.
pub const VOID_GRACE_SECS: i64 = 86_400;

#[event]
pub struct Resolved {
    pub market: Pubkey,
    pub status: Status,
    pub price: i64,
    pub publish_ts: i64,
}

#[derive(Accounts)]
pub struct Accrue<'info> {
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    #[account(mut)]
    pub market: Box<Account<'info, Market>>,
    /// CHECK: owner, discriminator, verification level and feed are checked in `oracle::read_price`.
    pub price_update: UncheckedAccount<'info>,
}

pub fn accrue(ctx: Context<Accrue>) -> Result<()> {
    let market = &mut ctx.accounts.market;
    require!(market.status == Status::Open, FloorError::MarketNotOpen);
    pricing::accrue(market, Clock::get()?.unix_timestamp)
}

pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market_key = ctx.accounts.market.key();
    let market = &mut ctx.accounts.market;
    require!(market.status == Status::Open, FloorError::MarketNotOpen);
    require!(now >= market.expiry_ts, FloorError::NotExpired);

    let msg = oracle::read_price(&ctx.accounts.price_update, &market.feed_id)?;
    // Uniquely the first update at or after expiry: nobody can shop for a price.
    require!(
        msg.prev_publish_time < market.expiry_ts && msg.publish_time >= market.expiry_ts,
        FloorError::WrongPriceUpdate
    );

    let expiry = market.expiry_ts;
    pricing::accrue(market, expiry)?;

    let late = msg.publish_time - expiry > MAX_RESOLVE_DELAY_SECS;
    market.status = if late || !msg.is_confident(market.max_conf_bps) {
        Status::Void
    } else if msg.price < market.strike {
        Status::ResolvedBelow
    } else {
        Status::ResolvedAtOrAbove
    };
    market.resolved_price = msg.price;
    market.resolved_publish_ts = msg.publish_time;

    emit!(Resolved {
        market: market_key,
        status: market.status,
        price: msg.price,
        publish_ts: msg.publish_time,
    });
    Ok(())
}

pub fn void_stale(ctx: Context<Accrue>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market_key = ctx.accounts.market.key();
    let market = &mut ctx.accounts.market;
    require!(market.status == Status::Open, FloorError::MarketNotOpen);
    require!(
        now >= market.expiry_ts + VOID_GRACE_SECS,
        FloorError::GraceNotElapsed
    );
    market.status = Status::Void;
    emit!(Resolved {
        market: market_key,
        status: Status::Void,
        price: 0,
        publish_ts: 0,
    });
    Ok(())
}
