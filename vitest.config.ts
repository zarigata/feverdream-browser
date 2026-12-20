import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@feverdream/crypto': fileURLToPath(new URL('./packages/crypto/src/index.ts', import.meta.url)),
      '@feverdream/sync-core': fileURLToPath(new URL('./packages/sync-core/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/desktop/test/**/*.test.ts'],
    // AppleDouble resource-fork sidecars (._*) are not test files.
    exclude: ['**/node_modules/**', '**/dist/**', '**/._*'],
    environment: 'node',
    testTimeout: 30000,
  },
});
