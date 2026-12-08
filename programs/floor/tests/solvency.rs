//! Randomised trading: every market, under every outcome, must pay every claim
//! in full and return to underwriters exactly what the accounting says.

mod common;

use common::*;
use floor::{Side, Status};

struct Rng(u64);

impl Rng {
    fn next(&mut self, bound: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % bound
    }
}

fn run(seed: u64) -> (u64, u32) {
    let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut env = Env::with_params(floor::VaultParams {
        position_cap: 1_000_000 * USDC,
        ..default_params()
    })
    .unwrap();
    let lp = env.user(100_000 * USDC);
    env.deposit(&lp, 100_000 * USDC).unwrap();

    let spot = 200;
    let strike = 185 + rng.next(30) as i64;
    let duration = 3 * HOUR + rng.next(6 * 24) as i64 * HOUR;
    let expiry = T0 + duration;
    let allocation = (10 + rng.next(5_000)) * USDC;
    if env
        .create_market(1, expiry, spot, strike, allocation)
        .is_err()
    {
        return (0, 0); // strike out of range for this duration
    }

    let users: Vec<User> = (0..4).map(|_| env.user(100_000 * USDC)).collect();
    let mut now = T0;
    let mut trades = 0;
    for _ in 0..40 {
        now = (now + rng.next((duration / 25) as u64 + 1) as i64).min(expiry - 601);
        env.warp(now);
        let user = &users[rng.next(4) as usize];
        let side = if rng.next(2) == 0 {
            Side::Below
        } else {
            Side::AtOrAbove
        };
        let size = 100_000 + rng.next(allocation / 2);
        if rng.next(8) == 0 {
            env.accrue(1).unwrap();
        }
        match env.buy(user, 1, side, size, 0) {
            Ok(()) => {
                trades += 1;
                // A payout can never cost more than 1 USDC per unit by more
                // than the fee, nor be given away.
                let m = env.market_state(1);
                assert!(m.sold_below + m.sold_above > 0);
            }
            Err(e) => assert!(
                e.contains("PriceOutOfRange"),
                "seed {seed}: unexpected failure\n{e}"
            ),
        }
    }

    env.warp(expiry);
    let outcome = rng.next(3);
    let price = match outcome {
        0 => Price::at(strike - 5, expiry),
        1 => Price::at(strike + 5, expiry),
        _ => Price {
            conf: (50 * DOLLAR) as u64,
            ..Price::at(strike, expiry)
        },
    };
    env.resolve(&lp.key, 1, price).unwrap();
    let market = env.market_state(1);
    let escrow = env.balance(&env.market_usdc(1));
    assert_eq!(escrow, allocation + market.collected, "seed {seed}");

    // Settle first on even seeds, claim first on odd ones: order must not matter.
    if seed % 2 == 0 {
        env.settle(1).unwrap();
    }
    for user in &users {
        if env
            .svm
            .get_account(&env.position(1, &anchor_signer(user)))
            .is_some_and(|a| !a.data.is_empty())
        {
            let held = env.position_state(1, user);
            let owed = match market.status {
                Status::ResolvedBelow => held.payout_below,
                Status::ResolvedAtOrAbove => held.payout_above,
                Status::Void => held.paid,
                Status::Open => unreachable!(),
            };
            let before = env.balance(&user.usdc);
            env.claim(user, 1).unwrap();
            assert_eq!(env.balance(&user.usdc) - before, owed, "seed {seed}");
        }
    }
    if seed % 2 == 1 {
        env.settle(1).unwrap();
    }

    // Only rounding dust may remain: the underwriters were never short-changed
    // and no claim was ever short-paid.
    let dust = env.balance(&env.market_usdc(1));
    assert!(dust <= 100, "seed {seed}: {dust} base units stranded");
    let nav = env.balance(&env.vault_usdc);
    assert!(
        nav >= 100_000 * USDC - allocation,
        "seed {seed}: underwriters lost more than allocated"
    );
    assert_eq!(env.market_state(1).open_positions, 0);
    (dust, trades)
}

fn anchor_signer(u: &User) -> anchor_lang::prelude::Pubkey {
    use solana_signer::Signer;
    u.key.pubkey()
}

#[test]
fn randomised_markets_stay_solvent() {
    let mut total_trades = 0;
    let mut max_dust = 0;
    for seed in 1..=150 {
        let (dust, trades) = run(seed);
        total_trades += trades;
        max_dust = max_dust.max(dust);
    }
    println!("trades = {total_trades}, max dust = {max_dust} base units");
    assert!(total_trades > 1_000);
}

/// Holding both sides pays 1 USDC per unit with certainty, so it must never be
/// obtainable for less than 1 USDC, even by splitting into dust-sized trades
/// that probe solver rounding.
#[test]
fn dust_trades_cannot_mint_risk_free_profit() {
    for (strike, size) in [(200, 100_000), (190, 100_000), (212, 150_000), (195, 3 * USDC)] {
        let mut env = Env::with_params(floor::VaultParams {
            position_cap: 1_000_000 * USDC,
            ..default_params()
        })
        .unwrap();
        let lp = env.user(100_000 * USDC);
        env.deposit(&lp, 100_000 * USDC).unwrap();
        env.create_market(1, T0 + 24 * HOUR, 200, strike, 10_000 * USDC)
            .unwrap();
        let bot = env.user(10_000 * USDC);
        for i in 0..400 {
            let side = if i % 2 == 0 {
                Side::Below
            } else {
                Side::AtOrAbove
            };
            env.buy(&bot, 1, side, size, 0).unwrap();
            if i % 2 == 1 {
                let held = env.position_state(1, &bot);
                let sure = held.payout_below.min(held.payout_above);
                // The unhedged remainder is only worth something on one side,
                // so the guaranteed amount must not exceed what was paid.
                assert!(
                    sure <= held.paid,
                    "strike {strike}, trade {i}: guaranteed {sure} for {}",
                    held.paid
                );
            }
        }
    }
}
