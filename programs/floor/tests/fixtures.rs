//! Export real program accounts for the client-side tests and UI preview:
//!   cargo test -p floor --release --test fixtures -- --ignored

mod common;

use common::*;
use floor::Side;
use solana_signer::Signer;
use std::fmt::Write;

#[test]
#[ignore = "writes data/fixtures.json"]
fn dump_fixtures() {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let mut env = Env::new();
    env.warp(now);
    let lp = env.user(10_000 * USDC);
    env.deposit(&lp, 5_000 * USDC).unwrap();
    let expiry = now + 26 * HOUR;
    for (id, strike) in [(1, 190), (2, 195), (3, 200)] {
        env.create_market(id, expiry, 200, strike, 160 * USDC)
            .unwrap();
    }
    let buyer = env.user(500 * USDC);
    env.buy(&buyer, 2, Side::Below, 12 * USDC, 0).unwrap();
    let spot = env.price_account(Price::at(200, now));

    let market = env.market_state(2);
    let mut quotes = String::new();
    // Program results for a range of sizes, to check the client quote against.
    for (i, amount) in [1u64, 5, 20, 40].into_iter().enumerate() {
        let mut m = market.clone_state();
        let gross = amount * USDC;
        let fee = (gross as u128 * m.fee_bps as u128).div_ceil(10_000) as u64;
        for (j, side) in [Side::Below, Side::AtOrAbove].into_iter().enumerate() {
            floor::pricing::accrue(&mut m, now + 3 * HOUR).unwrap();
            let mut trial = m.clone_state();
            let payout = floor::pricing::swap_in(&mut trial, side, gross - fee, now + 3 * HOUR)
                .unwrap();
            if i + j > 0 {
                quotes.push(',');
            }
            write!(
                quotes,
                r#"{{"side":{j},"gross":{gross},"at":{},"payout":{payout}}}"#,
                now + 3 * HOUR
            )
            .unwrap();
        }
    }

    let mut keys = vec![env.vault, env.vault_usdc, spot];
    for id in 1..=3 {
        keys.push(env.market(id));
        keys.push(env.market_usdc(id));
    }
    keys.push(env.position(2, &buyer.key.pubkey()));
    let accounts: Vec<String> = keys
        .iter()
        .map(|k| {
            let a = env.svm.get_account(k).unwrap();
            let hex: String = a.data.iter().map(|b| format!("{b:02x}")).collect();
            format!(
                r#"{{"pubkey":"{k}","owner":"{}","lamports":{},"hex":"{hex}"}}"#,
                a.owner, a.lamports
            )
        })
        .collect();
    let json = format!(
        r#"{{"vault":"{}","priceAccount":"{spot}","market":"{}","accounts":[{}],"quotes":[{quotes}]}}"#,
        env.vault,
        env.market(2),
        accounts.join(",")
    );
    let dir = format!("{}/../../sdk/fixtures", env!("CARGO_MANIFEST_DIR"));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(format!("{dir}/accounts.json"), json).unwrap();
}

trait CloneState {
    fn clone_state(&self) -> floor::Market;
}

impl CloneState for floor::Market {
    fn clone_state(&self) -> floor::Market {
        use anchor_lang::{AnchorDeserialize, AnchorSerialize};
        let mut bytes = Vec::new();
        self.serialize(&mut bytes).unwrap();
        floor::Market::deserialize(&mut bytes.as_slice()).unwrap()
    }
}
