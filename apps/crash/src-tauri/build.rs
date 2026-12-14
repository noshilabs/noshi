// The desktop app's commands, allowed to noshi's windows only (the desktop app's build_app.rs).

include!("../../desktop/src-tauri/src/command_list.rs");
include!("../../desktop/src-tauri/build_app.rs");

fn main() {
  // the interface is built into the binary: a new build of it is a new binary
  println!("cargo:rerun-if-changed=../ui/dist");
  // and so is a build with another app in it, or none (main.rs)
  println!("cargo:rerun-if-env-changed=CRASH_MARKET_ORIGIN");
  build_app(COMMANDS);
}
