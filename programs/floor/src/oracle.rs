//! Minimal, strict reader for Pyth pull-oracle `PriceUpdateV2` accounts.

use anchor_lang::prelude::*;

use crate::errors::FloorError;

/// Pyth Solana Receiver program (same address on mainnet and devnet).
pub const PYTH_RECEIVER_ID: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
/// sha256("account:PriceUpdateV2")[..8]
pub const PRICE_UPDATE_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
/// All strikes and prices are stored at 10^-8 USD.
pub const PRICE_EXPONENT: i32 = -8;

#[derive(AnchorDeserialize)]
enum VerificationLevel {
    Partial {
        #[allow(dead_code)]
        num_signatures: u8,
    },
    Full,
}

#[derive(AnchorDeserialize)]
pub struct PriceMessage {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
    pub prev_publish_time: i64,
    pub ema_price: i64,
    pub ema_conf: u64,
}

/// Read a fully verified price update for `feed_id`.
pub fn read_price(account: &AccountInfo, feed_id: &[u8; 32]) -> Result<PriceMessage> {
    require_keys_eq!(
        *account.owner,
        PYTH_RECEIVER_ID,
        FloorError::InvalidOracleAccount
    );
    let data = account.try_borrow_data()?;
    require!(
        data.len() > 8 && data[..8] == PRICE_UPDATE_DISCRIMINATOR,
        FloorError::InvalidOracleAccount
    );
    // Skip the discriminator and the 32-byte write authority.
    let mut rest: &[u8] = data.get(40..).ok_or(FloorError::InvalidOracleAccount)?;
    let level = VerificationLevel::deserialize(&mut rest)?;
    require!(
        matches!(level, VerificationLevel::Full),
        FloorError::InvalidOracleAccount
    );
    let msg = PriceMessage::deserialize(&mut rest)?;
    require!(msg.feed_id == *feed_id, FloorError::FeedMismatch);
    require!(
        msg.exponent == PRICE_EXPONENT,
        FloorError::InvalidOracleAccount
    );
    Ok(msg)
}

impl PriceMessage {
    /// Positive price with a confidence interval within `max_conf_bps`.
    pub fn is_confident(&self, max_conf_bps: u16) -> bool {
        self.price > 0
            && (self.conf as u128) * 10_000 <= (self.price as u128) * (max_conf_bps as u128)
    }
}
