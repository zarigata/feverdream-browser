#!/usr/bin/env node
// Optional Castlabs ECS (Electron for Content Security / Widevine) switcher.
//
// Invoked in release CI, not locally by default:
//   FEVERDREAM_USE_ECS=1 node scripts/use-ecs.mjs
//
// Env:
//   FEVERDREAM_USE_ECS=1      enable (anything else → prints skip, exit 0)
//   ECS_VERSION=<ver>         override Electron version to fetch (default: node_modules/electron version)
//   ECS_TAG=<tag>             override full Castlabs release tag, e.g. "v45.5.0+wvcus"
//   ECS_PLATFORM / ECS_ARCH   override npm_config_platform/npm_config_arch/process platform-arch
//   FEVERDREAM_REQUIRE_ECS=1  exit 1 instead of warning + exit 0 when download/verify fails
//   GITHUB_ENV                when set, appends ELECTRON_OVERRIDE_DIST_PATH=<dir>
//
// The ECS zip is extracted to apps/desktop/.ecs/electron. electron-builder honors
// ELECTRON_OVERRIDE_DIST_PATH (and the generated electron-builder.ecs.yml
// `electronDist: .ecs/electron`). No package.json is modified.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, appendFileSync, readdirSync, symlinkSync } from 'node:fs';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ecsRoot = path.join(root, '.ecs');
const ecsDist = path.join(ecsRoot, 'electron');

function log(msg) { console.log(`[use-ecs] ${msg}`); }
function fail(msg) {
  if (process.env.FEVERDREAM_REQUIRE_ECS === '1') {
    console.error(`[use-ecs] ERROR: ${msg}`);
    process.exit(1);
  }
  console.warn(`[use-ecs] WARNING: ${msg} — falling back to stock Electron (no Widevine).`);
  console.warn('[use-ecs] Set FEVERDREAM_REQUIRE_ECS=1 to make this a hard failure.');
  process.exit(0);
}

if (process.env.FEVERDREAM_USE_ECS !== '1') {
  log('FEVERDREAM_USE_ECS is not "1" — skipping ECS switch (stock Electron build).');
  process.exit(0);
}

function readElectronVersion() {
  const candidates = [
    path.join(root, 'node_modules/electron/package.json'),
    path.join(root, '../../node_modules/electron/package.json'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) {
      try { return JSON.parse(readFileSync(p, 'utf8')).version; } catch { /* next */ }
    }
  }
  return null;
}

const baseVersion = (process.env.ECS_VERSION || readElectronVersion() || '').replace(/^v/, '').replace(/\+.*$/, '');
if (!baseVersion) fail('could not determine Electron version (node_modules/electron not installed and ECS_VERSION unset)');

const platform = process.env.ECS_PLATFORM || process.env.npm_config_platform || process.platform;
const arch = process.env.ECS_ARCH || process.env.npm_config_arch || process.arch;
const tag = process.env.ECS_TAG || `v${baseVersion}+wvcus`;
const cleanTag = tag.startsWith('v') ? tag : `v${tag}`;
// Castlabs asset names keep the leading v: electron-v<ver>+wvcus-<platform>-<arch>.zip
const asset = `electron-${cleanTag}-${platform}-${arch}.zip`;
const url = `https://github.com/castlabs/electron-releases/releases/download/${tag}/${asset}`;

log(`Electron ${baseVersion} → Castlabs ECS ${tag} (${platform}-${arch})`);
log(`Downloading ${url}`);

try {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'FeverDream-use-ecs' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);

  mkdirSync(ecsRoot, { recursive: true });
  const zipPath = path.join(ecsRoot, asset);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(zipPath));
  log(`Downloaded ${(await import('node:fs')).statSync(zipPath).size} bytes → ${path.relative(root, zipPath)}`);

  // macOS Finder/volumes may drop AppleDouble companion files next to the zip.
  try {
    for (const f of readdirSync(ecsRoot)) if (f.startsWith('._')) rmSync(path.join(ecsRoot, f), { force: true });
  } catch { /* ignore */ }

  const AdmZip = require('adm-zip');
  const zip = new AdmZip(zipPath);
  rmSync(ecsDist, { recursive: true, force: true });
  mkdirSync(ecsDist, { recursive: true });
  zip.extractAllTo(ecsDist, true);

  // adm-zip does not recreate POSIX symlinks (macOS framework versions use
  // them); without this, Electron.app fails to launch with a dyld error.
  // It also extracts macOS AppleDouble (._*) entries, which we drop.
  if (process.platform !== 'win32') {
    let symlinks = 0;
    for (const entry of zip.getEntries()) {
      const parts = entry.entryName.split('/');
      if (parts.some((p) => p.startsWith('._'))) continue;
      const mode = (entry.header.attr >>> 16) & 0o170000;
      if (mode !== 0o120000) continue;
      const dest = path.join(ecsDist, entry.entryName);
      try {
        const target = entry.getData().toString('utf8').trim();
        rmSync(dest, { force: true });
        mkdirSync(path.dirname(dest), { recursive: true });
        symlinkSync(target, dest);
        symlinks++;
      } catch {
        /* best effort */
      }
    }
    if (symlinks) log(`Restored ${symlinks} symlinks from ECS zip`);
  }
  const pruneJunk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('._')) { try { rmSync(path.join(dir, e.name), { recursive: true, force: true }); } catch { /* ignore */ } }
      else if (e.isDirectory()) pruneJunk(path.join(dir, e.name));
    }
  };
  pruneJunk(ecsDist);

  // Castlabs zips mirror Electron's dist zip (files at root). Be tolerant of a single top-level folder.
  let distDir = ecsDist;
  if (!existsSync(path.join(distDir, 'version'))) {
    const entries = zip.getEntries().map((e) => e.entryName.split('/')[0]).filter(Boolean);
    const top = [...new Set(entries)];
    if (top.length === 1 && existsSync(path.join(ecsDist, top[0], 'version'))) {
      distDir = path.join(ecsDist, top[0]);
    } else {
      throw new Error(`ECS zip has no "version" file (entries: ${top.slice(0, 5).join(', ')})`);
    }
  }

  const zipVersion = readFileSync(path.join(distDir, 'version'), 'utf8').trim();
  const zipBase = zipVersion.replace(/^v/, '').replace(/\+.*$/, '');
  if (zipBase !== baseVersion) {
    throw new Error(`ECS version mismatch: zip has "${zipVersion}", expected Electron ${baseVersion}`);
  }
  log(`Verified ECS dist version: ${zipVersion}`);

  // electron-builder config for explicit use (base config + override env both work).
  const ecsConfigPath = path.join(root, 'electron-builder.ecs.yml');
  const relDist = path.relative(root, distDir).split(path.sep).join('/');
  writeFileSync(
    ecsConfigPath,
    [
      '# Generated by scripts/use-ecs.mjs — do not commit.',
      'extends: ./electron-builder.yml',
      `electronDist: ${relDist}`,
      '',
    ].join('\n'),
  );
  log(`Wrote ${path.relative(root, ecsConfigPath)} (electronDist: ${relDist})`);

  const overridePath = path.resolve(distDir);
  log(`ECS_DIST_PATH=${overridePath}`);
  if (process.env.GITHUB_ENV) {
    appendFileSync(process.env.GITHUB_ENV, `ELECTRON_OVERRIDE_DIST_PATH=${overridePath}\nECS_DIST_PATH=${overridePath}\n`);
    log('Exported ELECTRON_OVERRIDE_DIST_PATH to $GITHUB_ENV');
  } else {
    log(`export ELECTRON_OVERRIDE_DIST_PATH="${overridePath}"`);
  }
  log('ECS ready. electron-builder will honor ELECTRON_OVERRIDE_DIST_PATH automatically.');
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
