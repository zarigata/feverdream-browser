#!/usr/bin/env node
// Builds the FeverDream desktop app: main process + preload (esbuild → CJS)
// and the chrome renderer (Vite → dist/renderer).
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import { rm, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const external = ['electron', 'original-fs', 'node:*'];
export const mainBuildOptions = {
  entryPoints: [
    path.join(root, 'src/main/index.ts'),
    path.join(root, 'src/preload/chrome.ts'),
    path.join(root, 'src/preload/content.ts'),
  ],
  outdir: path.join(dist, 'main'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: true,
  external,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production') },
  loader: { '.wasm': 'binary' },
};

async function main() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  // 1. Main + preloads
  await build({
    ...mainBuildOptions,
    entryPoints: {
      index: path.join(root, 'src/main/index.ts'),
      chrome: path.join(root, 'src/preload/chrome.ts'),
      tab: path.join(root, 'src/preload/tab.ts'),
    },
    outdir: path.join(dist, 'main'),
    outExtension: { '.js': '.cjs' },
  });

  // 2. Renderer (chrome UI)
  await viteBuild({
    configFile: path.join(root, 'vite.config.ts'),
    root: path.join(root, 'src/renderer'),
    logLevel: 'info',
    build: {
      outDir: path.join(dist, 'renderer'),
      emptyOutDir: true,
      sourcemap: true,
    },
  });

  // 2b. Generate bundled UI sound assets (synthesized WAVs) into the renderer build
  try {
    const { generate, outDir } = await import('./gen-audio.mjs');
    generate();
    await cp(outDir, path.join(dist, 'renderer', 'assets', 'audio'), { recursive: true });
  } catch (err) {
    console.warn('audio generation skipped', err);
  }

  // 3. Static assets copied next to the app
  await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true });
  // `config/` ships read-only defaults that the main process reads at
  // startup. It must always exist (even if empty) so the dist has the
  // directory layout electron-builder expects.
  await mkdir(path.join(root, 'config'), { recursive: true });
  await cp(path.join(root, 'config'), path.join(dist, 'config'), { recursive: true });

  console.log('\nFeverDream desktop build complete →', dist);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
