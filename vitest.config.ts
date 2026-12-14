import { defineConfig } from 'vitest/config';

export default defineConfig({
  // JSX in apps/web is Preact (automatic runtime). Only the web client uses JSX.
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}'],
    // PGlite cold start (WASM load + migrations) can exceed Vitest's 5 s default on Windows.
    testTimeout: 30000,
    // The cold start runs in each DB test file's beforeEach (first test of the file), and hooks
    // have their own 10 s default. On a busy machine that made the first test fail at random.
    hookTimeout: 30000,
  },
});
