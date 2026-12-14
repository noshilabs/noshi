// The project's names, in one place. The command is noshi since 2026-12-09 (it was `ni`, which still works as an
// alias the release installs); the binary is also named in crates/ni-cli/Cargo.toml ([[bin]]). The environment's
// NI_* variables, the ~/.ni home and the keychain's service are part of the CLI's contract and stay.

/// The product, as people read it.
pub const PRODUCT: &str = "The New Internet";

/// The command line's binary; `ni`, its old name, runs it too.
pub const BINARY: &str = "noshi";

/// The home folder under the user's home directory (NI_HOME overrides it): ~/.ni.
pub const HOME_DIR: &str = ".ni";

/// The OS keychain's service for a passphrase remembered for agents (`noshi unlock --remember`).
pub const KEYCHAIN_SERVICE: &str = "The New Internet (ni)";

/// The app's local socket for agents, in $NI_HOME/run/ (Unix).
pub const APP_SOCKET: &str = "app.sock";

/// The app's named pipe for agents (Windows), followed by a hash of $NI_HOME so homes don't meet.
pub const APP_PIPE: &str = "the-new-internet-app";

/// The MCP server's name in agents' configs, and the agent skill's name.
pub const MCP_SERVER: &str = "new-internet";
