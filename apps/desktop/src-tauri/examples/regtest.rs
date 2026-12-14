// The box's regtest chain for the app's end-to-end test (apps/desktop/e2e): money for an account of the public test
// phrase, from the faucet (account 0, mined to when it runs low), and blocks on demand. It needs NI_REGTEST_RPC,
// NI_REGTEST_ORD, NI_REGTEST_INDEXER and the login (NI_REGTEST_RPC_USER, NI_REGTEST_RPC_PASS), which
// tools/box-app.sh --regtest sets. Nothing it prints is a secret: no login, no phrase.
//
//   regtest fund <account> <litoshis> [coins]   pays <coins> separate coins (1 by default), a block after each
//   regtest mine <blocks>                         mines to the faucet, then waits for ord to read the blocks
//   regtest address <account>                     the account's receive address

use {
  ni_core::{
    Endpoints, Network,
    clients::{Ord, Rpc},
    config::RpcAuth,
    http::{Http, ReqwestHttp},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions, Options},
    send::Amount,
    store::{FsStore, SystemClock},
  },
  std::{sync::Arc, time::Duration},
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn env(name: &str) -> String {
  std::env::var(name)
    .unwrap_or_else(|_| panic!("{name} is not set: run this through tools/box-app.sh --regtest"))
}

fn wallet(account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .expect("the test phrase opens")
}

struct Chain {
  http: Arc<dyn Http>,
  rpc: Rpc,
  ord: Ord,
}

impl Chain {
  fn new() -> Self {
    let http: Arc<dyn Http> = Arc::new(ReqwestHttp::new().expect("an HTTP client"));
    Self {
      rpc: Rpc::new(
        &env("NI_REGTEST_RPC"),
        Some((env("NI_REGTEST_RPC_USER"), env("NI_REGTEST_RPC_PASS"))),
        http.clone(),
      ),
      ord: Ord::new(&env("NI_REGTEST_ORD"), http.clone()),
      http,
    }
  }

  /// The faucet: account 0, in a home of its own.
  fn faucet(&self) -> Ni {
    let home = std::env::temp_dir().join("ni-e2e-faucet");
    std::fs::create_dir_all(&home).expect("a temp folder");
    let ni = Ni::new(NiOptions {
      network: Network::Regtest,
      endpoints: Endpoints {
        ord: Some(env("NI_REGTEST_ORD")),
        rpc: Some(env("NI_REGTEST_RPC")),
        indexer: Some(env("NI_REGTEST_INDEXER")),
        fee_rate: Some(1.0),
        ..Endpoints::default()
      },
      rpc_auth: Some(RpcAuth::UserPass {
        user: env("NI_REGTEST_RPC_USER"),
        password: env("NI_REGTEST_RPC_PASS"),
      }),
      store: Arc::new(FsStore::new(home)),
      http: self.http.clone(),
      clock: Arc::new(SystemClock),
    })
    .expect("the faucet opens");
    ni.unlock_with(wallet(0)).expect("the faucet unlocks");
    ni
  }

  /// Mines to the faucet, then waits until ord has read the blocks.
  async fn mine(&self, blocks: u32) -> u32 {
    self
      .rpc
      .generate_to_address(blocks, &wallet(0).receive(0).address)
      .await
      .expect("the node mines");
    let height = self.rpc.get_block_count().await.expect("the node answers");
    for _ in 0..480 {
      if self.ord.blockheight().await.ok().flatten().unwrap_or(0) >= height {
        return height;
      }
      tokio::time::sleep(Duration::from_millis(250)).await;
    }
    panic!("ord did not reach block {height}");
  }
}

#[tokio::main]
async fn main() {
  let args = std::env::args().skip(1).collect::<Vec<_>>();
  let number = |i: usize| -> u64 {
    args.get(i).and_then(|a| a.parse().ok()).unwrap_or_else(|| {
      panic!("usage: regtest fund <account> <litoshis> [coins] | mine <blocks> | address <account>")
    })
  };
  match args.first().map(String::as_str) {
    Some("address") => println!("{}", wallet(number(1) as u32).receive(0).address),
    Some("mine") => {
      let chain = Chain::new();
      println!("{}", chain.mine(number(1) as u32).await);
    }
    Some("fund") => {
      let chain = Chain::new();
      let faucet = chain.faucet();
      let to = wallet(number(1) as u32).receive(0).address;
      let amount = number(2);
      let coins = args.get(3).map_or(1, |_| number(3));
      for _ in 0..coins {
        if faucet
          .balance()
          .await
          .expect("the faucet's coins")
          .spendable
          < amount + 100_000
        {
          eprintln!("the faucet is low: mining 101 blocks");
          chain.mine(101).await;
        }
        let plan = faucet
          .plan_send(&to, Amount::Lit(amount), &Options::default())
          .await
          .expect("a payment plan");
        let sent = faucet.confirm(&plan).await.expect("the payment goes out");
        chain.mine(1).await;
        println!("{}", sent.txids[0]);
      }
    }
    _ => {
      panic!("usage: regtest fund <account> <litoshis> [coins] | mine <blocks> | address <account>")
    }
  }
}
