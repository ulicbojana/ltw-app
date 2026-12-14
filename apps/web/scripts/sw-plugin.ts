import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url));

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

/**
 * Emits dist/sw.js with the list of every built file (plus public/) to precache,
 * and a version hash of that list so a new build replaces the old cache.
 * Kept in-house instead of Workbox: the worker is ~50 lines and adds no dependencies.
 */
export function serviceWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'ltw-service-worker',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).map((f) => '/' + f);
      const pub = publicDir ? listFiles(publicDir).map((f) => '/' + relative(publicDir, f).split('\\').join('/')) : [];
      const files = [...new Set(['/', ...built, ...pub])].sort();
      const template = readFileSync(join(here, 'sw-template.js'), 'utf8');
      const hash = createHash('sha256');
      hash.update(template);
      for (const f of Object.keys(bundle).sort()) {
        const item = bundle[f]!;
        hash.update(f);
        hash.update(item.type === 'chunk' ? item.code : typeof item.source === 'string' ? item.source : Buffer.from(item.source));
      }
      const source = template
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}
