/**
 * Fails when the Snapshot JavaScript is over budget (brief 10.1: under 200 KB gzipped).
 * CI fails at 190 KB to keep headroom (plan 3.4). Run after `vite build`.
 * Today the whole client is the Snapshot, so every built JS file counts; when the
 * account and check-in routes arrive as separate chunks, count only the Snapshot route.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const BUDGET_BYTES = 190 * 1024;

export function gzippedJsSize(dir: string): { total: number; files: { name: string; bytes: number }[] } {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.js'))
    .map((name) => ({ name, bytes: gzipSync(readFileSync(join(dir, name)), { level: 9 }).length }));
  return { total: files.reduce((s, f) => s + f.bytes, 0), files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const { total, files } = gzippedJsSize(dist);
  for (const f of files) console.log(`${f.name}: ${(f.bytes / 1024).toFixed(1)} KB gzipped`);
  console.log(`Total JS: ${(total / 1024).toFixed(1)} KB gzipped (budget ${BUDGET_BYTES / 1024} KB)`);
  if (files.length === 0) {
    console.error('No JS found in dist/. Run the build first.');
    process.exit(1);
  }
  if (total > BUDGET_BYTES) {
    console.error('Over budget.');
    process.exit(1);
  }
}
