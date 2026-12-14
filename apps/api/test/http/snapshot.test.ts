import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { scoreSnapshot } from '@ltw/engine';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';

const content = loadContent();

const STATEMENTS = ['s1', 's2', 's3', 's4', 'm1', 'm2', 'm3', 'm4', 'f1', 'f2', 'f3', 'f4', 'b1', 'b2', 'b3', 'b4'];

function body(overrides: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  const answers: Record<string, string> = {};
  for (const id of STATEMENTS) answers[id] = overrides[id] ?? 'never';
  return { chosenTopic: 'sleep', answers, roles: ['none'], ...extra };
}

/** Collects every log line the server writes. */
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

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function server(opts: Parameters<typeof buildServer>[0] = {}) {
  app = await buildServer({ content, logger: false, ...opts });
  return app;
}

const post = (a: FastifyInstance, payload: unknown) =>
  a.inject({ method: 'POST', url: '/v1/snapshot/score', payload: payload as object });

describe('POST /v1/snapshot/score', () => {
  it('returns the engine result, ids only, safety first, nothing stored', async () => {
    const a = await server();
    const input = body({ s1: 'almostAlways', s2: 'often', s3: 'often', m1: 'sometimes' });
    const res = await post(a, input);

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const json = res.json();
    const expected = scoreSnapshot(input as never, content.snapshotRules, content.snapshotSafetyRules);

    expect(Object.keys(json)[0]).toBe('stored');
    expect(Object.keys(json)[1]).toBe('safety');
    expect(json.stored).toBe(false);
    expect(json.safety).toEqual(expected.safety);
    expect(json.rulesVersion).toBe(content.snapshotRules.version);
    expect(json.pattern).toBe(expected.pattern);
    expect(json.links).toEqual(expected.links);
    expect(json.areaWords).toEqual(expected.areaWords);
    expect(json.herWords).toEqual(expected.herWords);
    expect(json.framedTopic).toEqual(expected.framedTopic);
    // Area words only; no numeric scores go to the client.
    expect(json).not.toHaveProperty('topicScores');
  });

  it('is deterministic: the same answers give the same response', async () => {
    const a = await server();
    const input = body({ f1: 'often', b4: 'preferNotToSay' }, { chosenTopic: 'focus', roles: ['none'] });
    const first = (await post(a, input)).json();
    const second = (await post(a, input)).json();
    expect(second).toEqual(first);
    expect(first.unanswered).toEqual(['b4']);
  });

  it('passes the [PROVISIONAL] safety flags through (m3 and m4 Almost always)', async () => {
    const a = await server();
    const input = body({ m3: 'almostAlways', m4: 'almostAlways' }, { chosenTopic: 'mood' });
    const json = (await post(a, input)).json();
    const expected = scoreSnapshot(input as never, content.snapshotRules, content.snapshotSafetyRules);
    expect(json.safety).toEqual(expected.safety);
    expect(json.safety.personalisationStopped).toBe(true);
  });

  it('rejects a body that does not match the schema without echoing values', async () => {
    const a = await server();
    const res = await post(a, body({ s1: 'veryOften' }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_request');
    expect(res.body).not.toContain('veryOften');
  });

  it('rejects unknown fields', async () => {
    const a = await server();
    const res = await post(a, body({}, { email: 'x@example.com' }));
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('x@example.com');
  });

  it.each([
    ['a missing statement', () => { const b = body(); delete (b.answers as Record<string, string>).s1; return b; }],
    ['an unknown statement', () => { const b = body(); (b.answers as Record<string, string>).zz = 'never'; return b; }],
    ['an unknown topic', () => body({}, { chosenTopic: 'skin' })],
    ['"Prefer not to say" where it is not allowed', () => body({ s1: 'preferNotToSay' })],
  ])('returns 400 invalid_snapshot for %s', async (_name, make) => {
    const a = await server();
    const res = await post(a, make());
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_snapshot');
  });

  it('does not echo a malformed JSON body', async () => {
    const a = await server();
    const res = await a.inject({
      method: 'POST',
      url: '/v1/snapshot/score',
      headers: { 'content-type': 'application/json' },
      payload: '{"answers": {"m3": "almostAlways"',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('almostAlways');
  });

  it('rejects an oversized body', async () => {
    const a = await server();
    const res = await post(a, body({}, { roles: Array.from({ length: 32 }, () => 'r'.repeat(600)) }));
    expect(res.statusCode).toBe(413);
  });

  it('never writes answers to the log, also on errors', async () => {
    const sink = logSink();
    const a = await server({ logger: sink.logger });
    await post(a, body({ m3: 'almostAlways', m4: 'often' }, { chosenTopic: 'mood', roles: ['carer'] }));
    await post(a, body({ m3: 'almostAlways', s1: 'preferNotToSay' }));
    await a.inject({
      method: 'POST',
      url: '/v1/snapshot/score',
      headers: { 'content-type': 'application/json' },
      payload: '{"answers": {"m3": "almostAlways"',
    });

    const log = sink.lines.join('');
    expect(sink.lines.length).toBeGreaterThan(0);
    for (const needle of ['almostAlways', 'often', 'preferNotToSay', 'carer', '"m3"', 'answers', 'mood']) {
      expect(log).not.toContain(needle);
    }
    // Request lines carry the route and status, not the client IP.
    expect(log).toContain('/v1/snapshot/score');
    expect(log).not.toContain('127.0.0.1');
  });

  it('rate limits per IP', async () => {
    const a = await server({ rateLimitPerMinute: 2 });
    expect((await post(a, body())).statusCode).toBe(200);
    expect((await post(a, body())).statusCode).toBe(200);
    expect((await post(a, body())).statusCode).toBe(429);
  });
});
