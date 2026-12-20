#!/usr/bin/env node
// Zero-dependency static build: copies apps/site static files → apps/site/dist.
import { rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const STATIC = [
  'index.html',
  'privacy.html',
  'terms.html',
  'security.html',
  'docs.html',
  '404.html',
  'styles.css',
  'app.js',
  'robots.txt',
  'sitemap.xml',
  'favicon.svg',
  'logo.svg',
  'og-image.svg',
];

// macOS AppleDouble / DS_Store junk must never ship.
const isJunk = (name) => name.startsWith('._') || name === '.DS_Store';

// Copy bytes, not metadata: cpSync on external volumes can spawn AppleDouble
// `._*` sidecars for every file. Skipping junk names and writing raw bytes
// keeps dist clean (15 real files).
function copyFile(src, dest) {
  writeFileSync(dest, readFileSync(src));
}

function copyDir(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src)) {
    if (isJunk(name)) continue;
    const s = path.join(src, name);
    const d = path.join(dest, name);
    if (statSync(s).isDirectory()) copyDir(s, d);
    else copyFile(s, d);
  }
}

function copyEntry(rel) {
  const src = path.join(root, rel);
  const dest = path.join(dist, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  if (statSync(src).isDirectory()) copyDir(src, dest);
  else copyFile(src, dest);
}

function countFiles(dir) {
  let n = 0;
  for (const name of readdirSync(dir)) {
    if (isJunk(name)) continue;
    const p = path.join(dir, name);
    n += statSync(p).isDirectory() ? countFiles(p) : 1;
  }
  return n;
}

function main() {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });

  for (const rel of STATIC) {
    if (!existsSync(path.join(root, rel))) throw new Error(`missing site source file: ${rel}`);
    copyEntry(rel);
  }
  // Directories copied verbatim (minus junk)
  for (const dir of ['mods', '.well-known']) {
    const p = path.join(root, dir);
    if (existsSync(p) && statSync(p).isDirectory()) copyEntry(dir);
  }

  const files = countFiles(dist);
  console.log(`FeverDream site built → ${dist} (${files} files)`);
}

try { main(); } catch (err) { console.error(err); process.exit(1); }
