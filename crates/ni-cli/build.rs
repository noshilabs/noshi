fn main() {
  // The wallet, inscription and MCP futures can exhaust the 1 MiB main stack in
  // Windows debug builds. Reserve 8 MiB for noshi.exe only, committed on demand.
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
    && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc")
  {
    println!("cargo::rustc-link-arg-bin=noshi=/STACK:8388608");
  }
}
