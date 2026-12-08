//! The product guarantees (PRD section 6), demonstrated against the SBF binary.

mod common;

use common::*;
use floor::{Side, Status};
use solana_signer::Signer;

/// Vault with 10,000 USDC (epoch budget 1,000) and one market: spot $200,
/// strike $195, expiring in 24h, funded with 500 USDC.
fn setup() -> (Env, User, i64) {
    let mut env = Env::new();
    let lp = env.user(20_000 * USDC);
    env.deposit(&lp, 10_000 * USDC).unwrap();
    let expiry = T0 + 24 * HOUR;
    env.create_market(1, expiry, 200, 195, 500 * USDC).unwrap();
    (env, lp, expiry)
}

#[test]
fn opening_price_comes_from_oracle_and_sigma() {
    let (mut env, ..) = setup();
    let create_cu = std::mem::take(&mut env.max_cu);
    let buyer = env.user(100 * USDC);
    env.buy(&buyer, 1, Side::Below, 10 * USDC, 0).unwrap();
    let p = env.position_state(1, &buyer);
    // P(SOL < 195 | spot 200, 80% vol, 1 day) is about 0.28.
    let price = p.paid as f64 / p.payout_below as f64;
    assert!((0.26..0.34).contains(&price), "premium per $1 = {price}");
    println!(
        "premium per $1 = {price:.4}, CU: create_market = {create_cu}, buy = {}",
        env.max_cu
    );
    assert!(create_cu < 600_000 && env.max_cu < 600_000);
}

#[test]
fn g1_no_liquidation_and_g2_fixed_payout() {
    let (mut env, _lp, expiry) = setup();
    let hedger = env.user(100 * USDC);
    env.buy(&hedger, 1, Side::Below, 20 * USDC, 0).unwrap();
    let before = env.position_state(1, &hedger);

    // The market moves hard against the hedger and time passes.
    let other = env.user(2_000 * USDC);
    env.buy(&other, 1, Side::AtOrAbove, 400 * USDC, 0).unwrap();
    env.warp(T0 + 12 * HOUR);
    env.accrue(1).unwrap();

    let after = env.position_state(1, &hedger);
    assert_eq!(after.payout_below, before.payout_below);
    assert_eq!(after.paid, 20 * USDC);
    assert_eq!(env.balance(&hedger.usdc), 80 * USDC, "max loss = premium");

    env.warp(expiry + 5);
    env.resolve(&other.key, 1, Price::at(150, expiry)).unwrap();
    env.claim(&hedger, 1).unwrap();
    assert_eq!(
        env.balance(&hedger.usdc),
        80 * USDC + before.payout_below,
        "each payout unit redeems at exactly 1 USDC"
    );
    env.claim(&other, 1).unwrap();
}

#[test]
fn g3_only_the_first_oracle_update_after_expiry_resolves() {
    let (mut env, _lp, expiry) = setup();
    let stranger = env.user(0);

    expect_err(
        env.resolve(&stranger.key, 1, Price::at(100, expiry)),
        "NotExpired",
    );
    env.warp(expiry + 600);

    // A later, more favourable update cannot be chosen.
    let later = Price {
        prev: expiry + 20,
        ..Price::at(100, expiry + 21)
    };
    expect_err(env.resolve(&stranger.key, 1, later), "WrongPriceUpdate");
    // Nor can one from before expiry.
    expect_err(
        env.resolve(&stranger.key, 1, Price::at(100, expiry - 1)),
        "WrongPriceUpdate",
    );

    let good = Price::at(100, expiry);
    let key = anchor_lang::prelude::Pubkey::new_unique();
    // Forged owner, partial verification, wrong feed.
    env.set_price(key, floor::ID, 1, FEED, good);
    expect_err(
        env.resolve_with(&stranger.key, 1, key),
        "InvalidOracleAccount",
    );
    let receiver = floor::oracle::PYTH_RECEIVER_ID;
    env.set_price(key, receiver, 0, FEED, good);
    expect_err(
        env.resolve_with(&stranger.key, 1, key),
        "InvalidOracleAccount",
    );
    env.set_price(key, receiver, 1, [9u8; 32], good);
    expect_err(env.resolve_with(&stranger.key, 1, key), "FeedMismatch");

    // Anyone can resolve with the right one; it cannot be resolved twice.
    env.resolve(&stranger.key, 1, good).unwrap();
    assert_eq!(env.market_state(1).status, Status::ResolvedBelow);
    expect_err(
        env.resolve(&stranger.key, 1, Price::at(300, expiry)),
        "MarketNotOpen",
    );
}

#[test]
fn g3_price_exactly_at_strike_is_not_below() {
    let (mut env, _lp, expiry) = setup();
    let anyone = env.user(0);
    env.warp(expiry);
    env.resolve(&anyone.key, 1, Price::at(195, expiry)).unwrap();
    assert_eq!(env.market_state(1).status, Status::ResolvedAtOrAbove);
}

fn assert_full_refund(env: &mut Env, lp: &User, buyers: [(&User, u64); 2]) {
    assert_eq!(env.market_state(1).status, Status::Void);
    env.settle(1).unwrap();
    for (user, start) in buyers {
        env.claim(user, 1).unwrap();
        assert_eq!(env.balance(&user.usdc), start, "premium refunded in full");
    }
    assert_eq!(env.balance(&env.market_usdc(1)), 0);
    assert_eq!(env.balance(&env.vault_usdc), 10_000 * USDC);
    env.withdraw(lp, env.shares(lp)).unwrap();
    assert_eq!(env.balance(&lp.usdc), 20_000 * USDC);
}

fn two_buyers(env: &mut Env) -> (User, User) {
    let a = env.user(100 * USDC);
    let b = env.user(100 * USDC);
    env.buy(&a, 1, Side::Below, 37 * USDC, 0).unwrap();
    env.buy(&b, 1, Side::AtOrAbove, 61 * USDC, 0).unwrap();
    (a, b)
}

#[test]
fn g4_wide_confidence_voids_and_refunds() {
    let (mut env, lp, expiry) = setup();
    let (a, b) = two_buyers(&mut env);
    env.warp(expiry + 5);
    let wide = Price {
        conf: (5 * DOLLAR) as u64, // 2.5% of price, limit 1%
        ..Price::at(190, expiry + 1)
    };
    env.resolve(&a.key, 1, Price { prev: expiry - 1, ..wide })
        .unwrap();
    assert_full_refund(&mut env, &lp, [(&a, 100 * USDC), (&b, 100 * USDC)]);
}

#[test]
fn g4_stale_oracle_voids_and_refunds() {
    let (mut env, lp, expiry) = setup();
    let (a, b) = two_buyers(&mut env);
    env.warp(expiry + 600);
    // Oracle outage: the first update after expiry arrives five minutes late.
    let late = Price {
        prev: expiry - 10,
        ..Price::at(100, expiry + 300)
    };
    env.resolve(&b.key, 1, late).unwrap();
    assert_full_refund(&mut env, &lp, [(&a, 100 * USDC), (&b, 100 * USDC)]);
}

#[test]
fn g4_no_oracle_at_all_voids_after_grace() {
    let (mut env, lp, expiry) = setup();
    let (a, b) = two_buyers(&mut env);
    env.warp(expiry + 23 * HOUR);
    expect_err(env.void_stale(&a.key, 1), "GraceNotElapsed");
    env.warp(expiry + 24 * HOUR);
    env.void_stale(&a.key, 1).unwrap();
    assert_full_refund(&mut env, &lp, [(&a, 100 * USDC), (&b, 100 * USDC)]);
}

#[test]
fn g5_allocation_beyond_loss_budget_is_rejected() {
    let (mut env, _lp, expiry) = setup();
    // 500 of the 1,000 budget is used.
    expect_err(
        env.create_market(2, expiry, 200, 195, 500 * USDC + 1),
        "LossBudgetExceeded",
    );
    env.create_market(2, expiry, 200, 190, 500 * USDC).unwrap();
    expect_err(
        env.create_market(3, expiry, 200, 195, USDC),
        "LossBudgetExceeded",
    );

    // Settling one market does not free budget inside the same epoch.
    let keeper = env.user(0);
    env.warp(expiry);
    env.resolve(&keeper.key, 1, Price::at(210, expiry)).unwrap();
    env.settle(1).unwrap();
    expect_err(
        env.create_market(3, expiry + 24 * HOUR, 200, 195, USDC),
        "LossBudgetExceeded",
    );
    expect_err(env.settle(1), "AlreadySettled");
}

#[test]
fn g5_worst_case_loss_stays_within_budget() {
    let mut env = Env::with_params(floor::VaultParams {
        position_cap: 1_000_000 * USDC,
        ..default_params()
    })
    .unwrap();
    let lp = env.user(10_000 * USDC);
    env.deposit(&lp, 10_000 * USDC).unwrap();
    let expiry = T0 + 24 * HOUR;
    env.create_market(1, expiry, 200, 190, 1_000 * USDC).unwrap();

    // An informed buyer takes as much of the winning side as the pool allows.
    let shark = env.user(1_000_000 * USDC);
    for hour in 0..20 {
        env.warp(T0 + hour * HOUR);
        let mut size = 2_000 * USDC;
        while size >= USDC {
            if env.buy(&shark, 1, Side::Below, size, 0).is_err() {
                size /= 2;
            }
        }
    }
    env.warp(expiry);
    env.resolve(&shark.key, 1, Price::at(100, expiry)).unwrap();
    env.claim(&shark, 1).unwrap();
    env.settle(1).unwrap();
    let nav = env.balance(&env.vault_usdc);
    println!("worst case NAV after = {}", nav as f64 / 1e6);
    assert!(nav >= 9_000 * USDC, "lost more than the 10% budget: {nav}");
}

#[test]
fn g6_failed_purchase_leaves_no_partial_state() {
    let (mut env, ..) = setup();
    let buyer = env.user(100 * USDC);
    let before = env.market_state(1);
    expect_err(
        env.buy(&buyer, 1, Side::Below, 10 * USDC, 1_000 * USDC),
        "SlippageExceeded",
    );
    // Insufficient funds fails at the transfer, after state was computed.
    assert!(env.buy(&buyer, 1, Side::Below, 101 * USDC, 0).is_err());
    assert_eq!(env.balance(&buyer.usdc), 100 * USDC);
    assert!(env.svm.get_account(&env.position(1, &buyer.key.pubkey())).is_none());
    let after = env.market_state(1);
    assert_eq!(after.reserve_below, before.reserve_below);
    assert_eq!(after.collected, 0);
}

#[test]
fn pause_blocks_new_risk_only() {
    let (mut env, lp, expiry) = setup();
    let buyer = env.user(100 * USDC);
    env.buy(&buyer, 1, Side::Below, 10 * USDC, 0).unwrap();
    let outsider = env.user(0);
    expect_err(env.set_paused(&outsider.key, true), "Unauthorized");
    let admin = env.admin.insecure_clone();
    env.set_paused(&admin, true).unwrap();

    expect_err(env.buy(&buyer, 1, Side::Below, 10 * USDC, 0), "Paused");
    expect_err(
        env.create_market(2, expiry, 200, 195, 100 * USDC),
        "Paused",
    );
    env.warp(expiry);
    env.resolve(&outsider.key, 1, Price::at(150, expiry)).unwrap();
    env.claim(&buyer, 1).unwrap();
    env.settle(1).unwrap();
    expect_err(env.deposit(&lp, USDC), "Paused");
    env.withdraw(&lp, env.shares(&lp)).unwrap();
}

#[test]
fn underwriter_flows_only_between_epochs() {
    let (mut env, lp, expiry) = setup();
    expect_err(env.deposit(&lp, USDC), "EpochActive");
    expect_err(env.withdraw(&lp, 1), "EpochActive");
    let keeper = env.user(0);
    env.warp(expiry);
    env.resolve(&keeper.key, 1, Price::at(210, expiry)).unwrap();
    env.settle(1).unwrap();
    // The window is protected from an immediately reopened epoch.
    expect_err(
        env.create_market(2, expiry + 24 * HOUR, 200, 195, USDC),
        "WithdrawWindow",
    );
    expect_err(env.deposit(&lp, 100_000 * USDC), "DepositCapExceeded");
    let thief = env.user(0);
    assert!(env.withdraw(&thief, 1).is_err());
    env.withdraw(&lp, env.shares(&lp)).unwrap();
    // Nobody bought: the underwriter gets everything back, less rounding dust.
    assert!(env.balance(&lp.usdc) >= 20_000 * USDC - 10);
    env.warp(expiry + 2 * HOUR);
    env.deposit(&lp, 100 * USDC).unwrap();
    env.create_market(2, expiry + 24 * HOUR, 200, 195, 10 * USDC)
        .unwrap();
    assert_eq!(env.vault_state().epoch, 2);
}

#[test]
fn claims_pay_only_the_owner() {
    let (mut env, _lp, expiry) = setup();
    let buyer = env.user(100 * USDC);
    let thief = env.user(0);
    env.buy(&buyer, 1, Side::Below, 10 * USDC, 0).unwrap();
    expect_err(env.claim(&buyer, 1), "MarketStillOpen");
    env.warp(expiry);
    env.resolve(&thief.key, 1, Price::at(150, expiry)).unwrap();
    // Redirecting the payout is rejected.
    assert!(env
        .claim_to(&thief.key, 1, buyer.key.pubkey(), thief.usdc)
        .is_err());
    // A third party (keeper auto-claim) may submit it.
    env.claim_to(&thief.key, 1, buyer.key.pubkey(), buyer.usdc)
        .unwrap();
    assert!(env.balance(&buyer.usdc) > 100 * USDC);
    assert!(env.claim(&buyer, 1).is_err(), "cannot claim twice");
}

#[test]
fn market_creation_is_gated_and_price_checked() {
    let (mut env, _lp, expiry) = setup();
    let outsider = env.user(0);
    let fresh = env.price_account(Price::at(200, T0));
    expect_err(
        env.create_market_with(&outsider.key, 2, expiry, 195, USDC, fresh),
        "Unauthorized",
    );
    let admin = env.admin.insecure_clone();
    let old = env.price_account(Price::at(200, T0 - 121));
    expect_err(
        env.create_market_with(&admin, 2, expiry, 195, USDC, old),
        "StalePrice",
    );
    // Strikes that make the cover nearly free or nearly certain are refused.
    expect_err(
        env.create_market(2, expiry, 200, 120, USDC),
        "StrikeOutOfRange",
    );
    expect_err(
        env.create_market(2, expiry, 200, 300, USDC),
        "StrikeOutOfRange",
    );
    expect_err(
        env.create_market(2, T0 + 300, 200, 200, USDC),
        "InvalidDuration",
    );
}

#[test]
fn trading_closes_before_expiry_and_caps_apply() {
    let (mut env, _lp, expiry) = setup();
    let buyer = env.user(10_000 * USDC);
    expect_err(
        env.buy(&buyer, 1, Side::Below, 1_500 * USDC, 0),
        "PriceOutOfRange",
    );
    assert!(env.buy(&buyer, 1, Side::Below, 1_000_000 * USDC, 0).is_err());
    env.warp(expiry - 599);
    expect_err(env.buy(&buyer, 1, Side::Below, USDC, 0), "TradingClosed");

    let mut capped = Env::with_params(floor::VaultParams {
        position_cap: 20 * USDC,
        ..default_params()
    })
    .unwrap();
    let lp = capped.user(10_000 * USDC);
    capped.deposit(&lp, 10_000 * USDC).unwrap();
    capped
        .create_market(1, expiry, 200, 195, 500 * USDC)
        .unwrap();
    let buyer = capped.user(100 * USDC);
    expect_err(
        capped.buy(&buyer, 1, Side::Below, 10 * USDC, 0),
        "PositionCapExceeded",
    );
}

#[test]
fn vault_parameters_are_bounded() {
    for bad in [
        floor::VaultParams {
            loss_budget_bps: 2_001,
            ..default_params()
        },
        floor::VaultParams {
            fee_bps: 501,
            ..default_params()
        },
        floor::VaultParams {
            sigma_bps: 100,
            ..default_params()
        },
    ] {
        assert!(Env::with_params(bad).is_err());
    }
}
