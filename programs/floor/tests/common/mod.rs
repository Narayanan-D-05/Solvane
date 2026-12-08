//! LiteSVM harness: real SBF binary, controllable clock, synthetic Pyth accounts.
#![allow(dead_code)]

use anchor_lang::prelude::Pubkey;
use anchor_lang::solana_program::instruction::Instruction;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use floor::oracle::{PRICE_UPDATE_DISCRIMINATOR, PYTH_RECEIVER_ID};
use floor::{Market, Position, Side, Vault, VaultParams};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_clock::Clock;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_keypair::Keypair;
use solana_signer::Signer;
use solana_transaction::Transaction;

pub const USDC: u64 = 1_000_000;
pub const DOLLAR: i64 = 100_000_000; // Pyth 10^-8
pub const HOUR: i64 = 3_600;
pub const FEED: [u8; 32] = [7u8; 32];
pub const T0: i64 = 1_800_000_000;

pub const TOKEN_ID: Pubkey = anchor_spl::token::ID;
const SYSTEM_ID: Pubkey = anchor_lang::system_program::ID;

pub struct Env {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub vault_usdc: Pubkey,
    /// Highest compute units seen per instruction label.
    pub max_cu: u64,
}

pub struct User {
    pub key: Keypair,
    pub usdc: Pubkey,
}

#[derive(Clone, Copy)]
pub struct Price {
    pub price: i64,
    pub conf: u64,
    pub publish: i64,
    pub prev: i64,
}

impl Price {
    pub fn at(dollars: i64, publish: i64) -> Self {
        Price {
            price: dollars * DOLLAR,
            conf: (DOLLAR / 20) as u64,
            publish,
            prev: publish - 1,
        }
    }
}

pub fn default_params() -> VaultParams {
    VaultParams {
        feed_id: FEED,
        loss_budget_bps: 1_000,
        fee_bps: 100,
        max_conf_bps: 100,
        sigma_bps: 8_000,
        deposit_cap: 100_000 * USDC,
        position_cap: 2_000 * USDC,
        trading_cutoff_secs: 600,
        withdraw_window_secs: 3_600,
    }
}

pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &floor::ID).0
}

impl Env {
    pub fn new() -> Self {
        Self::with_params(default_params()).expect("init vault")
    }

    pub fn with_params(params: VaultParams) -> Result<Self, String> {
        let mut svm = LiteSVM::new();
        let so = std::env::var("FLOOR_SO").unwrap_or_else(|_| {
            let target = std::env::var("CARGO_TARGET_DIR")
                .unwrap_or_else(|_| format!("{}/../../target", env!("CARGO_MANIFEST_DIR")));
            format!("{target}/deploy/floor.so")
        });
        svm.add_program_from_file(floor::ID, &so)
            .unwrap_or_else(|e| panic!("load {so}: {e:?} (run cargo-build-sbf first)"));
        set_time(&mut svm, T0);

        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 1_000_000_000_000).unwrap();
        let mint = Pubkey::new_unique();
        set_mint(&mut svm, mint);

        let id = 1u64.to_le_bytes();
        let vault = pda(&[b"vault", admin.pubkey().as_ref(), &id]);
        let vault_usdc = pda(&[b"vault_usdc", vault.as_ref()]);
        let mut env = Env {
            svm,
            admin,
            mint,
            vault,
            vault_usdc,
            max_cu: 0,
        };
        let ix = ix(
            floor::accounts::InitVault {
                authority: env.admin.pubkey(),
                vault,
                usdc_mint: mint,
                vault_usdc,
                token_program: TOKEN_ID,
                system_program: SYSTEM_ID,
            },
            floor::instruction::InitVault {
                vault_id: 1,
                params,
            },
        );
        let admin = env.admin.insecure_clone();
        env.send(ix, &admin)?;
        Ok(env)
    }

    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    pub fn warp(&mut self, ts: i64) {
        set_time(&mut self.svm, ts);
    }

    pub fn send(&mut self, ix: Instruction, signer: &Keypair) -> Result<(), String> {
        self.svm.expire_blockhash();
        let budget = ComputeBudgetInstruction::set_compute_unit_limit(1_400_000);
        let tx = Transaction::new_signed_with_payer(
            &[budget, ix],
            Some(&signer.pubkey()),
            &[signer],
            self.svm.latest_blockhash(),
        );
        match self.svm.send_transaction(tx) {
            Ok(meta) => {
                self.max_cu = self.max_cu.max(meta.compute_units_consumed);
                Ok(())
            }
            Err(e) => Err(format!("{:?}\n{}", e.err, e.meta.logs.join("\n"))),
        }
    }

    pub fn user(&mut self, usdc: u64) -> User {
        let key = Keypair::new();
        self.svm.airdrop(&key.pubkey(), 10_000_000_000).unwrap();
        let account = Pubkey::new_unique();
        set_token_account(&mut self.svm, account, self.mint, key.pubkey(), usdc);
        User { key, usdc: account }
    }

    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        let data = self.svm.get_account(token_account).unwrap().data;
        u64::from_le_bytes(data[64..72].try_into().unwrap())
    }

    pub fn price_account(&mut self, p: Price) -> Pubkey {
        let key = Pubkey::new_unique();
        self.set_price(key, PYTH_RECEIVER_ID, 1, FEED, p);
        key
    }

    /// `level`: 1 = fully verified, 0 = partial.
    pub fn set_price(&mut self, key: Pubkey, owner: Pubkey, level: u8, feed: [u8; 32], p: Price) {
        let mut data = PRICE_UPDATE_DISCRIMINATOR.to_vec();
        data.extend_from_slice(&[0u8; 32]);
        data.push(level);
        if level == 0 {
            data.push(5);
        }
        data.extend_from_slice(&feed);
        data.extend_from_slice(&p.price.to_le_bytes());
        data.extend_from_slice(&p.conf.to_le_bytes());
        data.extend_from_slice(&(-8i32).to_le_bytes());
        data.extend_from_slice(&p.publish.to_le_bytes());
        data.extend_from_slice(&p.prev.to_le_bytes());
        data.extend_from_slice(&p.price.to_le_bytes());
        data.extend_from_slice(&p.conf.to_le_bytes());
        data.extend_from_slice(&0u64.to_le_bytes());
        data.resize(134, 0);
        self.svm
            .set_account(
                key,
                Account {
                    lamports: 10_000_000,
                    data,
                    owner,
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }

    // --- instructions ---

    pub fn lp_position(&self, owner: &Pubkey) -> Pubkey {
        pda(&[b"lp", self.vault.as_ref(), owner.as_ref()])
    }

    fn lp_accounts(&self, u: &User) -> floor::accounts::LpFlow {
        floor::accounts::LpFlow {
            owner: u.key.pubkey(),
            vault: self.vault,
            vault_usdc: self.vault_usdc,
            owner_usdc: u.usdc,
            lp_position: self.lp_position(&u.key.pubkey()),
            token_program: TOKEN_ID,
            system_program: SYSTEM_ID,
        }
    }

    pub fn deposit(&mut self, u: &User, amount: u64) -> Result<(), String> {
        let ix = ix(self.lp_accounts(u), floor::instruction::Deposit { amount });
        self.send(ix, &u.key)
    }

    pub fn withdraw(&mut self, u: &User, shares: u64) -> Result<(), String> {
        let ix = ix(self.lp_accounts(u), floor::instruction::Withdraw { shares });
        self.send(ix, &u.key)
    }

    pub fn shares(&self, u: &User) -> u64 {
        self.load::<floor::LpPosition>(&self.lp_position(&u.key.pubkey()))
            .shares
    }

    pub fn market(&self, id: u64) -> Pubkey {
        pda(&[b"market", self.vault.as_ref(), &id.to_le_bytes()])
    }

    pub fn market_usdc(&self, id: u64) -> Pubkey {
        pda(&[b"market_usdc", self.market(id).as_ref()])
    }

    pub fn create_market_with(
        &mut self,
        signer: &Keypair,
        id: u64,
        expiry: i64,
        strike_dollars: i64,
        allocation: u64,
        price_update: Pubkey,
    ) -> Result<(), String> {
        let ix = ix(
            floor::accounts::CreateMarket {
                authority: signer.pubkey(),
                vault: self.vault,
                vault_usdc: self.vault_usdc,
                usdc_mint: self.mint,
                market: self.market(id),
                market_usdc: self.market_usdc(id),
                price_update,
                token_program: TOKEN_ID,
                system_program: SYSTEM_ID,
            },
            floor::instruction::CreateMarket {
                market_id: id,
                expiry_ts: expiry,
                strike: strike_dollars * DOLLAR,
                allocation,
            },
        );
        self.send(ix, signer)
    }

    /// Open a market with spot at `spot_dollars` right now.
    pub fn create_market(
        &mut self,
        id: u64,
        expiry: i64,
        spot_dollars: i64,
        strike_dollars: i64,
        allocation: u64,
    ) -> Result<(), String> {
        let now = self.now();
        let update = self.price_account(Price::at(spot_dollars, now));
        let admin = self.admin.insecure_clone();
        self.create_market_with(&admin, id, expiry, strike_dollars, allocation, update)
    }

    pub fn position(&self, id: u64, owner: &Pubkey) -> Pubkey {
        pda(&[b"position", self.market(id).as_ref(), owner.as_ref()])
    }

    pub fn buy(
        &mut self,
        u: &User,
        id: u64,
        side: Side,
        amount: u64,
        min_payout: u64,
    ) -> Result<(), String> {
        let ix = ix(
            floor::accounts::Buy {
                owner: u.key.pubkey(),
                vault: self.vault,
                market: self.market(id),
                market_usdc: self.market_usdc(id),
                owner_usdc: u.usdc,
                position: self.position(id, &u.key.pubkey()),
                token_program: TOKEN_ID,
                system_program: SYSTEM_ID,
            },
            floor::instruction::Buy {
                side,
                amount,
                min_payout,
            },
        );
        self.send(ix, &u.key)
    }

    pub fn resolve(&mut self, caller: &Keypair, id: u64, p: Price) -> Result<(), String> {
        let update = self.price_account(p);
        self.resolve_with(caller, id, update)
    }

    pub fn resolve_with(
        &mut self,
        caller: &Keypair,
        id: u64,
        price_update: Pubkey,
    ) -> Result<(), String> {
        let ix = ix(
            floor::accounts::Resolve {
                market: self.market(id),
                price_update,
            },
            floor::instruction::Resolve {},
        );
        self.send(ix, caller)
    }

    pub fn accrue(&mut self, id: u64) -> Result<(), String> {
        let ix = ix(
            floor::accounts::Accrue {
                market: self.market(id),
            },
            floor::instruction::Accrue {},
        );
        let admin = self.admin.insecure_clone();
        self.send(ix, &admin)
    }

    pub fn void_stale(&mut self, caller: &Keypair, id: u64) -> Result<(), String> {
        let ix = ix(
            floor::accounts::Accrue {
                market: self.market(id),
            },
            floor::instruction::VoidStale {},
        );
        self.send(ix, caller)
    }

    /// `caller` need not be the owner.
    pub fn claim_to(
        &mut self,
        caller: &Keypair,
        id: u64,
        owner: Pubkey,
        destination: Pubkey,
    ) -> Result<(), String> {
        let ix = ix(
            floor::accounts::Claim {
                market: self.market(id),
                market_usdc: self.market_usdc(id),
                owner,
                position: self.position(id, &owner),
                owner_usdc: destination,
                token_program: TOKEN_ID,
            },
            floor::instruction::Claim {},
        );
        self.send(ix, caller)
    }

    pub fn claim(&mut self, u: &User, id: u64) -> Result<(), String> {
        self.claim_to(&u.key, id, u.key.pubkey(), u.usdc)
    }

    pub fn settle(&mut self, id: u64) -> Result<(), String> {
        let ix = ix(
            floor::accounts::SettleMarket {
                vault: self.vault,
                vault_usdc: self.vault_usdc,
                market: self.market(id),
                market_usdc: self.market_usdc(id),
                token_program: TOKEN_ID,
            },
            floor::instruction::SettleMarket {},
        );
        let admin = self.admin.insecure_clone();
        self.send(ix, &admin)
    }

    pub fn set_paused(&mut self, signer: &Keypair, paused: bool) -> Result<(), String> {
        let ix = ix(
            floor::accounts::AdminOnly {
                authority: signer.pubkey(),
                vault: self.vault,
            },
            floor::instruction::SetPaused { paused },
        );
        self.send(ix, signer)
    }

    pub fn load<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let data = self.svm.get_account(key).expect("account").data;
        T::try_deserialize(&mut data.as_slice()).expect("deserialize")
    }

    pub fn vault_state(&self) -> Vault {
        self.load(&self.vault)
    }

    pub fn market_state(&self, id: u64) -> Market {
        self.load(&self.market(id))
    }

    pub fn position_state(&self, id: u64, u: &User) -> Position {
        self.load(&self.position(id, &u.key.pubkey()))
    }
}

fn ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction {
        program_id: floor::ID,
        accounts: accounts.to_account_metas(None),
        data: data.data(),
    }
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut clock = svm.get_sysvar::<Clock>();
    clock.unix_timestamp = ts;
    clock.slot += 1;
    svm.set_sysvar::<Clock>(&clock);
}

fn set_mint(svm: &mut LiteSVM, key: Pubkey) {
    let mut data = vec![0u8; 82];
    data[44] = 6; // decimals
    data[45] = 1; // initialised
    put(svm, key, data);
}

fn set_token_account(svm: &mut LiteSVM, key: Pubkey, mint: Pubkey, owner: Pubkey, amount: u64) {
    let mut data = vec![0u8; 165];
    data[..32].copy_from_slice(mint.as_ref());
    data[32..64].copy_from_slice(owner.as_ref());
    data[64..72].copy_from_slice(&amount.to_le_bytes());
    data[108] = 1; // initialised
    put(svm, key, data);
}

fn put(svm: &mut LiteSVM, key: Pubkey, data: Vec<u8>) {
    svm.set_account(
        key,
        Account {
            lamports: 10_000_000,
            data,
            owner: TOKEN_ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

/// Assert a transaction failed with a specific program error name.
pub fn expect_err(result: Result<(), String>, name: &str) {
    match result {
        Ok(()) => panic!("expected {name}, transaction succeeded"),
        Err(e) => assert!(e.contains(name), "expected {name}, got:\n{e}"),
    }
}
