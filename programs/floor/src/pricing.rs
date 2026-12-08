//! Pure pricing and pm-AMM state transitions, shared by instructions and tests.

use anchor_lang::prelude::*;
use fixed::types::I80F48;

use crate::amm::pm_math::{self, SwapSide};
use crate::errors::FloorError;
use crate::state::{Market, Side};

pub const SECONDS_PER_YEAR: i64 = 31_536_000;
/// Opening probability must fall in this range.
const OPEN_MIN: I80F48 = I80F48::lit("0.03");
const OPEN_MAX: I80F48 = I80F48::lit("0.97");
/// Phi^-1(0.99): trades may not push the price outside [1%, 99%].
const Z_LIMIT: I80F48 = I80F48::lit("2.3263");

/// Driftless lognormal probability that price ends below strike:
/// Phi((ln(K/S) + sigma^2 tau / 2) / (sigma sqrt(tau))).
pub fn opening_probability(
    spot: i64,
    strike: i64,
    sigma_bps: u32,
    tau_secs: i64,
) -> Result<I80F48> {
    require!(spot > 0 && strike > 0, FloorError::InvalidPrice);
    require!(tau_secs > 0, FloorError::InvalidDuration);
    // Reject strikes beyond 4x either way before taking ratios.
    require!(
        strike / 4 < spot && spot / 4 < strike,
        FloorError::StrikeOutOfRange
    );
    let ratio = I80F48::from_num(strike) / I80F48::from_num(spot);
    let ln_ratio = pm_math::ln_fixed(ratio)?;
    let sigma = I80F48::from_num(sigma_bps) / I80F48::from_num(10_000);
    let tau = I80F48::from_num(tau_secs) / I80F48::from_num(SECONDS_PER_YEAR);
    let vol = sigma * pm_math::sqrt_fixed(tau)?;
    require!(vol > I80F48::ZERO, FloorError::InvalidParams);
    let z = (ln_ratio + vol * vol / I80F48::from_num(2)) / vol;
    let p = pm_math::capital_phi_fixed(z)?;
    require!(
        p >= OPEN_MIN && p <= OPEN_MAX,
        FloorError::StrikeOutOfRange
    );
    Ok(p)
}

pub struct Opening {
    pub l_zero: I80F48,
    pub reserve_below: I80F48,
    pub reserve_above: I80F48,
    pub lp_below: I80F48,
    pub lp_above: I80F48,
}

/// Fund a pool at price `p` with `allocation` USDC.
///
/// At any price other than 50% one reserve is larger than the other. The pool is
/// sized so the larger one equals the allocation (fully collateralised); the
/// shortfall on the other side is credited to underwriters as a residual.
pub fn open_pool(allocation: u64, p: I80F48, tau_secs: i64) -> Result<Opening> {
    require!(allocation > 0, FloorError::InvalidBudget);
    require!(tau_secs > 0, FloorError::InvalidDuration);
    let d = I80F48::from_num(allocation);
    let u = pm_math::capital_phi_inv_fixed(p)?;
    let (x1, y1) = pm_math::xy_from_u_fast(u, I80F48::ONE);
    let larger = x1.max(y1);
    require!(larger > I80F48::ZERO, FloorError::MathOverflow);
    let l_eff = d / larger;
    let (x, y) = pm_math::xy_from_u_fast(u, l_eff);
    let (x, y) = (x.min(d), y.min(d));
    let l_zero = l_eff / pm_math::sqrt_fixed(I80F48::from_num(tau_secs))?;
    require!(l_zero > I80F48::ZERO, FloorError::MathOverflow);
    Ok(Opening {
        l_zero,
        reserve_below: x,
        reserve_above: y,
        lp_below: d - x,
        lp_above: d - y,
    })
}

/// Release liquidity to underwriters as L_eff = L_0 sqrt(T - t) decays.
/// At constant price reserves scale linearly with L_eff, so they only shrink.
pub fn accrue(market: &mut Market, now: i64) -> Result<()> {
    let now = now.min(market.expiry_ts);
    if now <= market.last_accrual_ts {
        return Ok(());
    }
    let old_t = market.expiry_ts - market.last_accrual_ts;
    let new_t = market.expiry_ts - now;
    let x = Market::fx(market.reserve_below);
    let y = Market::fx(market.reserve_above);
    let (nx, ny) = if new_t <= 0 {
        (I80F48::ZERO, I80F48::ZERO)
    } else {
        let ratio = pm_math::sqrt_fixed(I80F48::from_num(new_t) / I80F48::from_num(old_t))?
            .min(I80F48::ONE);
        (x * ratio, y * ratio)
    };
    market.lp_below = (Market::fx(market.lp_below) + (x - nx)).to_bits();
    market.lp_above = (Market::fx(market.lp_above) + (y - ny)).to_bits();
    market.reserve_below = nx.to_bits();
    market.reserve_above = ny.to_bits();
    market.last_accrual_ts = now;
    Ok(())
}

/// Current probability of `Below`, derived from reserves: Phi((y - x) / L_eff).
pub fn current_price(market: &Market, now: i64) -> Result<I80F48> {
    let l_eff = pm_math::l_effective(Market::fx(market.l_zero), market.expiry_ts - now)?;
    pm_math::price_from_reserves(
        Market::fx(market.reserve_below),
        Market::fx(market.reserve_above),
        l_eff,
    )
}

/// Swap `net` USDC into `side`. Updates reserves and returns the payout units.
/// The market must already be accrued to `now`.
pub fn swap_in(market: &mut Market, side: Side, net: u64, now: i64) -> Result<u64> {
    let l_eff = pm_math::l_effective(Market::fx(market.l_zero), market.expiry_ts - now)?;
    let x = Market::fx(market.reserve_below);
    let y = Market::fx(market.reserve_above);
    // A trade can never usefully exceed the pool depth by this much; rejecting
    // it early keeps the fixed-point solver in range.
    require!(
        net <= market.allocation.saturating_mul(10),
        FloorError::PriceOutOfRange
    );
    let side_out = match side {
        Side::Below => SwapSide::Yes,
        Side::AtOrAbove => SwapSide::No,
    };
    let r = pm_math::compute_swap_output(
        x,
        y,
        l_eff,
        I80F48::from_num(net),
        SwapSide::Usdc,
        side_out,
    )?;

    // The bought reserve must shrink; the solver saturates outside its range.
    let (bought_before, bought_after) = match side {
        Side::Below => (x, r.x_new),
        Side::AtOrAbove => (y, r.y_new),
    };
    require!(
        bought_after < bought_before && bought_after >= I80F48::ZERO,
        FloorError::PriceOutOfRange
    );
    let u = (r.y_new - r.x_new) / l_eff;
    require!(u > -Z_LIMIT && u < Z_LIMIT, FloorError::PriceOutOfRange);
    // The new reserves must lie on the curve (guards against solver failure).
    let (cx, cy) = pm_math::xy_from_u_fast(u, l_eff);
    let tolerance = I80F48::from_num(market.allocation / 10_000 + 10);
    require!(
        (cx - r.x_new).abs() <= tolerance && (cy - r.y_new).abs() <= tolerance,
        FloorError::PriceOutOfRange
    );

    market.reserve_below = r.x_new.to_bits();
    market.reserve_above = r.y_new.to_bits();
    Ok(r.output.max(I80F48::ZERO).to_num::<u64>())
}

/// Every outcome must be payable from the collateral backing the pool.
pub fn check_solvency(market: &Market) -> Result<()> {
    let backing =
        I80F48::from_num(market.allocation) + I80F48::from_num(market.collected - market.fees);
    let below = I80F48::from_num(market.sold_below)
        + Market::fx(market.lp_below)
        + Market::fx(market.reserve_below);
    let above = I80F48::from_num(market.sold_above)
        + Market::fx(market.lp_above)
        + Market::fx(market.reserve_above);
    require!(below <= backing && above <= backing, FloorError::Insolvent);
    Ok(())
}
