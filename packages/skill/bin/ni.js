#!/usr/bin/env node
// ni — The New Internet's command line (src/cli.js).
import { main } from '../src/cli.js';

process.exitCode = await main(process.argv.slice(2));
