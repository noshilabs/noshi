#!/usr/bin/env node
// `noshi` and `ni`, when the package is installed with npm (npm install -g noshi-app): they run the command line the
// installer put in place (~/.local/bin/noshi, or %LOCALAPPDATA%\Programs\noshi\bin\noshi.exe), installing it first,
// without the app, when it isn't there yet. The installed program does the work; this only finds it.
import { forward } from './run.js';

process.exit(forward(process.argv.slice(2)));
