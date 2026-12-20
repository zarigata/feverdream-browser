import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));

// Renderer build config. Root is src/renderer; output goes to dist/renderer.
// Two entry documents: index.html (browser chrome) and index.internal.html
// (internal feverdream:// pages), both loading from the same asset bundle.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'chrome140',
    sourcemap: true,
    cssMinify: true,
    rollupOptions: {
      input: {
        chrome: path.resolve(dir, 'src/renderer/index.html'),
        internal: path.resolve(dir, 'src/renderer/index.internal.html'),
      },
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: {
    alias: {
      '@shared': path.resolve(dir, 'src/shared'),
    },
  },
});
