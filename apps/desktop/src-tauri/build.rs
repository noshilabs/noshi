// The app's commands, allowed to the main window only (build_app.rs).

include!("src/command_list.rs");
include!("build_app.rs");

fn main() {
  build_app(COMMANDS);
}
