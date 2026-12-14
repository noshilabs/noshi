#!/usr/bin/env node
// `npx noshi-app`: runs the installer that ships in this package, the same one as `curl -fsSL …/install.sh | sh` on
// macOS and Linux and `irm …/install.ps1 | iex` on Windows (packages/skill/kit; a release writes its download address
// into both). It downloads noshi for this system and checks it against SHA256SUMS, and its signature, before installing
// anything; npm only carries the script. Its environment passes through (NOSHI_DOWNLOAD, NOSHI_APP and the rest).
import { install } from './run.js';

process.exit(install());
