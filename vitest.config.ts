import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    // PGlite cold start (WASM load + migrations) can exceed Vitest's 5 s default on Windows.
    testTimeout: 30000,
  },
});
