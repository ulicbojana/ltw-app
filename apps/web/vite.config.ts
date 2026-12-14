import { defineConfig } from 'vite';
import { serviceWorker } from './scripts/sw-plugin.js';

/**
 * PWA client (plan section 3). Preact with the automatic JSX runtime, no UI kit,
 * to keep the Snapshot under the 200 KB gzipped budget (brief 10.1; checked in CI by
 * scripts/check-bundle-size.ts).
 */
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  resolve: {
    alias: { react: 'preact/compat', 'react-dom': 'preact/compat' },
  },
  server: {
    // Resource and content files live at the repo root.
    fs: { allow: ['../..'] },
    // In development the API runs separately (npm start -w @ltw/api).
    proxy: { '/v1': 'http://localhost:3000' },
  },
  // `vite preview` serves the production build (with the service worker) for local checks.
  preview: { proxy: { '/v1': 'http://localhost:3000' } },
  build: {
    target: 'es2020',
    sourcemap: false,
  },
  plugins: [serviceWorker()],
});
