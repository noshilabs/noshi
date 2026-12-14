// What the package's commands share: running the installer for this system, and finding the command line it installs.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';

/** Where the installer puts the command line (install.sh's and install.ps1's NOSHI_INSTALL_DIR and their default). */
export function installed() {
  const dir =
    process.env.NOSHI_INSTALL_DIR ||
    (windows
      ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Programs', 'noshi', 'bin')
      : join(homedir(), '.local', 'bin'));
  return join(dir, windows ? 'noshi.exe' : 'noshi');
}

/**
 * Runs the installer that ships beside this script, with the environment given; the exit code it ended with.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function install(env = process.env) {
  const script = fileURLToPath(new URL(windows ? '../install.ps1' : '../install.sh', import.meta.url));
  const run = windows
    ? spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: 'inherit', env })
    : spawnSync('sh', [script], { stdio: 'inherit', env });
  if (run.error) {
    console.error(`noshi-app: couldn't run the installer: ${run.error.message}`);
    return 1;
  }
  return run.status ?? 1;
}

/**
 * Runs the installed command line with these arguments, installing it (without the app) first when it isn't there.
 * @param {string[]} args
 */
export function forward(args) {
  const program = installed();
  if (!existsSync(program)) {
    console.error(`noshi-app: noshi isn't installed yet; installing the command line to ${program}`);
    const status = install({ ...process.env, NOSHI_APP: '0' });
    if (status !== 0 || !existsSync(program)) return status || 1;
  }
  // never this script again (NOSHI_INSTALL_DIR pointed at npm's own commands)
  if (realpathSync(program) === realpathSync(fileURLToPath(new URL('./noshi.js', import.meta.url)))) {
    console.error(`noshi-app: ${program} is this package's own command; install noshi somewhere else`);
    return 1;
  }
  const run = spawnSync(program, args, { stdio: 'inherit' });
  if (run.error) {
    console.error(`noshi-app: couldn't run ${program}: ${run.error.message}`);
    return 1;
  }
  if (run.signal) process.kill(process.pid, run.signal);
  return run.status ?? 1;
}
