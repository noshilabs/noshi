# Contributing

Thank you for helping. noshi is early, so the most useful things are bug reports with clear steps, fixes with tests,
and questions about anything the docs leave unclear.

## Before you start

- **Read [README.md](README.md)** for how the repository is laid out and how to build it.
- **Open an issue first** for anything bigger than a small fix, so we can agree on the approach before you spend time
  on it.
- **Security problems go privately**, as [SECURITY.md](SECURITY.md) says, never in a public issue.
- **Protocol changes are special.** [docs/PROTOCOL.md](docs/PROTOCOL.md) decides who owns what on chain, and every
  mirror must reach the same answer from the same chain. A change to its rules starts as an issue, gets reviewed on
  its own, and lands in the protocol code, the ord fork's index and the test vectors together. Fixes to wording are
  welcome as ordinary pull requests.

## Making a change

- Keep a pull request to one change, with a short description of what it does and why.
- Add or update tests: `cargo test` for the Rust crates, `npm test` or `npx vitest run` for the interfaces and
  packages (README.md, Tests, lists them).
- Rust is formatted with `cargo fmt` (the settings are in `rustfmt.toml`) and should pass `cargo clippy`.
- Follow the style of the code around your change, including its comments: plain, full sentences that say why.
- Anything that spends money keeps the two steps every face uses: a plan that shows what will happen and what it
  costs, then a confirmation. Nothing signs or sends on its own.
- Don't add trackers, analytics or calls to new outside services, and never commit keys, recovery words, passwords or
  `.env` files.

## Licensing

By contributing, you agree that your contribution is licensed under the MIT license in [LICENSE](LICENSE), unless the
file itself or [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) says otherwise for that file. If you add
something made by someone else (code, a font, a picture, a page), say where it came from and under what license, and
add it to [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
