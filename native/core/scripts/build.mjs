#!/usr/bin/env node
// Builds the feverdream-core N-API addon with napi-rs. Output:
// index.<platform>.node in this folder. Skips gracefully when cargo is
// unavailable; the desktop app falls back to the pure-TS implementations.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

if (spawnSync('cargo', ['--version'], { stdio: 'ignore' }).status !== 0) {
  console.log('native/core: cargo not found. Skipping native build; desktop app will use TS fallback.');
  process.exit(0);
}

if (!fs.existsSync(path.join(dir, 'node_modules'))) {
  console.log('native/core: installing napi-rs CLI...');
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund', '--workspaces=false'], dir);
}

console.log('native/core: building release addon...');
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build:addon'], dir);
console.log('native/core: done');
