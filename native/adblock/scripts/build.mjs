#!/usr/bin/env node
// Builds the adblock-rust N-API addon with napi-rs (requires the Rust
// toolchain). Run `rustup target add` prerequisites per platform; CI installs
// Rust before invoking this. Output: index.<platform>.node in this folder.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

if (!fs.existsSync(path.join(dir, 'Cargo.toml'))) {
  console.error('native/adblock: Cargo.toml missing');
  process.exit(1);
}

const cargo = spawnSync('cargo', ['--version'], { stdio: 'ignore' });
if (cargo.status !== 0) {
  console.error('native/adblock: cargo not found. Skipping native build; the desktop app will use the pure-TS Ghostery engine fallback.');
  process.exit(0);
}

if (!fs.existsSync(path.join(dir, 'node_modules'))) {
  console.log('native/adblock: installing napi-rs CLI...');
  run(npmCmd, ['install', '--no-audit', '--no-fund', '--workspaces=false'], dir);
}

console.log('native/adblock: building release addon...');
run(npmCmd, ['run', 'build:addon'], dir);
console.log('native/adblock: done');
