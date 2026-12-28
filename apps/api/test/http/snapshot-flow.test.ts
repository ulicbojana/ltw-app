import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';

const content = loadContent();

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function logSink() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { lines, logger: { level: 'trace', stream } };
}

async function server(opts: Parameters<typeof buildServer>[0] = {}) {
  app = await buildServer({ content, logger: false, ...opts });
  return app;
}

const post = (a: FastifyInstance, url: string, payload: unknown) =>
  a.inject({ method: 'POST', url, payload: payload as object });

describe('POST /v1/snapshot/entry (brief 8.1)', () => {
  it('returns no exit for an age in range, nothing stored', async () => {
    const res = await post(await server(), '/v1/snapshot/entry', { age: 45 });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ stored: false, entryRulesVersion: content.entryRules.version, exit: null });
  });

  it('returns the age exit outside 38-55', async () => {
    const res = await post(await server(), '/v1/snapshot/entry', { age: 30 });
    expect(res.json().exit).toBe('age');
  });

  it('returns the exit for a ticked safety-check item', async () => {
    const res = await post(await server(), '/v1/snapshot/entry', { safetyItems: ['weight_loss_or_lump'] });
    expect(res.json().exit).toBe('see_doctor_first');
  });

  it('rejects an empty body and unknown items without echoing them', async () => {
    const a = await server();
    expect((await post(a, '/v1/snapshot/entry', {})).statusCode).toBe(400);
    const res = await post(a, '/v1/snapshot/entry', { safetyItems: ['secret-item-xyz'] });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('secret-item-xyz');
  });
});

describe('POST /v1/snapshot/checks (brief 8.2, 4.5)', () => {
  it('asks 6a after Mood when m3 is Often, safety first', async () => {
    const res = await post(await server(), '/v1/snapshot/checks', {
      chosenTopic: 'mood',
      answers: { m1: 'never', m2: 'never', m3: 'often', m4: 'never' },
    });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(Object.keys(json).slice(0, 2)).toEqual(['stored', 'safety']);
    expect(json.stored).toBe(false);
    expect(json.safety.showSafetyQuestion).toBe(true);
    expect(json.safety.safetyRulesVersion).toBe(content.snapshotSafetyRules.version);
    // [PROVISIONAL] what Close leads to after "Yes" comes from the server, so it changes without a release.
    expect(json.safety.onCloseAfterYes).toBe('calm_end');
  });

  it('returns null while the answers do not decide it', async () => {
    const res = await post(await server(), '/v1/snapshot/checks', { chosenTopic: 'focus', answers: {} });
    expect(res.json().safety.showSafetyQuestion).toBeNull();
    expect(res.json().askQuietPlace).toBeNull();
  });

  it('decides the quiet-place question', async () => {
    const res = await post(await server(), '/v1/snapshot/checks', { chosenTopic: 'focus', answers: { s2: 'often' } });
    expect(res.json().askQuietPlace).toBe(true);
  });

  it('never writes answers to the log', async () => {
    const sink = logSink();
    const a = await server({ logger: sink.logger });
    await post(a, '/v1/snapshot/checks', { chosenTopic: 'mood', answers: { m3: 'almostAlways', m4: 'almostAlways' } });
    await post(a, '/v1/snapshot/entry', { age: 47, safetyItems: ['cancer_now'] });
    const log = sink.lines.join('\n');
    expect(log).not.toContain('almostAlways');
    expect(log).not.toContain('cancer');
    expect(log).not.toContain('"age"');
    expect(log).not.toContain('safetyItems');
  });
});
