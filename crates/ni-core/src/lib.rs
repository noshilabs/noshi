//! ni-core: The New Internet's wallet, one Rust core under the desktop app, the `ni` CLI, `noshi mcp` and (later) the
//! web playground (docs/APP.md). A port of the JavaScript reference (`packages/wallet` and `packages/skill`), checked
//! against it transaction for transaction.

pub mod accounts;
pub mod address;
pub mod addresses;
pub mod allowance;
pub mod app;
pub mod asks;
pub mod browse;
pub mod chain;
pub mod clients;
pub mod config;
pub mod contacts;
pub mod cosign;
pub mod effect;
pub mod envelope;
pub mod error;
pub mod etch;
pub mod flows;
pub mod http;
pub mod inscribe;
pub mod journal;
pub mod keys;
pub mod keystore;
pub mod ltc20;
pub mod market;
pub mod message;
pub mod names;
pub mod netview;
pub mod network;
pub mod ni;
pub mod partial;
pub mod plan;
pub mod plans;
pub mod runes;
pub mod send;
pub mod settling;
pub mod site;
pub mod store;
pub mod tx;

pub use {
  error::{Error, Result},
  network::{Endpoints, Network},
  tx::{DEFAULT_POSTAGE, MAX_FEE_RATE, MIN_FEE_RATE},
};
