// The command line's Cargo package and binary, for the release scripts (apps/crash/tools/release-*): the workspace
// package with a binary called noshi, or ni (its name before the rename), as `cargo metadata` reports them. Prints
// "<package> <binary>", so the scripts build whichever name crates/ni-cli/Cargo.toml gives it today.
//   node tools/cli-bin.mjs

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const metadata = JSON.parse(
  execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
);
for (const name of ['noshi', 'ni']) {
  for (const pkg of metadata.packages) {
    const bin = pkg.targets.find((target) => target.kind.includes('bin') && target.name === name);
    if (bin) {
      console.log(`${pkg.name} ${bin.name}`);
      process.exit(0);
    }
  }
}
console.error('cli-bin.mjs: no package in the workspace has a binary called noshi or ni');
process.exit(1);
