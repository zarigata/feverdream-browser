#!/usr/bin/env node
// Smoke test: boots the built Electron app headlessly (or on a display) for a
// few seconds, checks the chrome renderer and internal pages load without
// renderer errors, then quits. Used by CI on Linux (xvfb-run).
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Resolve the Electron launcher from the workspace root or the app's own node_modules.
const electron = process.env.FEVERDREAM_ELECTRON || (() => {
  const candidates = [
    path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'),
    path.resolve(root, '..', '..', 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'),
    path.resolve(root, '..', '..', 'node_modules', 'electron', 'dist', process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : process.platform === 'win32' ? 'electron.exe' : 'electron'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
})();
const main = path.join(root, 'dist', 'main', 'index.cjs');
const timeoutMs = Number(process.env.FD_SMOKE_TIMEOUT_MS || 25000);

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-smoke-'));
const env = {
  ...process.env,
  ELECTRON_ENABLE_LOGGING: '1',
  FEVERDREAM_SMOKE: '1',
};
// Linux CI has no sandbox.
if (process.platform === 'linux') env.ELECTRON_DISABLE_SANDBOX = '1';

const args = [main, `--user-data-dir=${userData}`];
if (process.platform === 'linux') args.unshift('--no-sandbox');

const child = spawn(electron, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
let finished = false;

const finish = (code, reason) => {
  if (finished) return;
  finished = true;
  clearTimeout(killTimer);
  console.log(output);
  console.log(`\n[smoke] ${reason}`);
  try {
    child.kill('SIGTERM');
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    process.exit(code);
  }, 800);
};

const killTimer = setTimeout(() => {
  const ok = output.includes('[smoke] ready');
  finish(ok ? 0 : 2, ok ? 'app reached ready state (timeout reached)' : 'timed out waiting for ready');
}, timeoutMs);

child.stdout.on('data', (d) => {
  const s = d.toString();
  output += s;
  if (s.includes('[smoke] ready')) finish(0, 'app reached ready state');
});
child.stderr.on('data', (d) => {
  output += d.toString();
});
child.on('exit', (code) => finish(code ?? 1, `app exited early with code ${code}`));
