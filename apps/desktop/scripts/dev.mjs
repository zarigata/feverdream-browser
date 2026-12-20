#!/usr/bin/env node
// Dev runner: builds main/preload with esbuild, starts Vite dev server for the
// chrome UI, then launches Electron pointed at the dev server.
import { build, context } from 'esbuild';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainBuildOptions } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronBin = path.join(root, '..', '..', 'node_modules', '.bin', 'electron');

async function main() {
  const ctx = await context({
    ...mainBuildOptions,
    entryPoints: {
      index: path.join(root, 'src/main/index.ts'),
      chrome: path.join(root, 'src/preload/chrome.ts'),
      tab: path.join(root, 'src/preload/tab.ts'),
    },
    outdir: path.join(root, 'dist', 'main'),
    outExtension: { '.js': '.cjs' },
    sourcemap: 'inline',
  });
  await ctx.watch();

  const server = await createServer({
    configFile: path.join(root, 'vite.config.ts'),
    root: path.join(root, 'src/renderer'),
    server: { port: 5173, strictPort: true },
  });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/';
  console.log('Renderer dev server:', url);

  const child = spawn(electronBin, [path.join(root, 'dist', 'main', 'index.cjs')], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RENDERER_URL: url, NODE_ENV: 'development' },
  });
  child.on('exit', async () => {
    await server.close();
    await ctx.dispose();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
