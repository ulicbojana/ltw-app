import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  checkEntry,
  EntryInputError,
  scoreSnapshot,
  snapshotChecks,
  SnapshotInputError,
  type PartialSnapshotInput,
  type SnapshotInput,
} from '@ltw/engine';
import { saveSnapshot, SnapshotSaveError, type SnapshotSaveDeps } from '../snapshot/service.js';
import { sealSnapshotRecord, snapshotInputsDigest } from '../snapshot/record.js';
import { call, requireSession } from './auth.js';
import type { ApiContent } from './content.js';
import { HttpError } from './errors.js';

/**
 * Request shape only. Which statements, topics and roles exist is data in the rules
 * and is checked by the engine (SnapshotInputError), not hard-coded here.
 */
export const snapshotScoreRequest = z.strictObject({
  chosenTopic: z.string().min(1).max(32),
  answers: z.record(
    z.string().min(1).max(32),
    z.enum(['never', 'sometimes', 'often', 'almostAlways', 'preferNotToSay']),
  ),
  roles: z.array(z.string().min(1).max(64)).max(32),
});

const answer = z.enum(['never', 'sometimes', 'often', 'almostAlways', 'preferNotToSay']);

export const snapshotChecksRequest = z.strictObject({
  chosenTopic: z.string().min(1).max(32),
  answers: z.record(z.string().min(1).max(32), answer),
});

/** Screen 16. Which ids exist is data (snapshot-rules.json, snapshot-options.json), checked by the engine. */
export const snapshotSaveRequest = z.strictObject({
  consentTicket: z.string().min(1).max(2048),
  record: z.string().min(1).max(8192),
  ...snapshotScoreRequest.shape,
  periods: z.string().min(1).max(64),
  treatments: z.array(z.string().min(1).max(64)).max(32),
  tried: z.record(z.string().min(1).max(64), z.string().min(1).max(64).nullable()),
  fitsLife: z.strictObject({
    minutes: z.number().int(),
    energy: z.string().min(1).max(64),
    quietPlace: z.boolean().nullable(),
  }),
});

export const entryRequest = z
  .strictObject({
    age: z.number().int().min(0).max(150).optional(),
    safetyItems: z.array(z.string().min(1).max(64)).max(32).optional(),
  })
  .refine((b) => b.age !== undefined || b.safetyItems !== undefined, { message: 'age or safetyItems' });

function invalid(error: z.ZodError): never {
  // Paths and codes only: never echo submitted values.
  const fields = error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
  throw new HttpError(400, 'invalid_request', 'Request does not match the schema', { fields });
}

/**
 * POST /v1/snapshot/score (plan 3.1, 6.1).
 *
 * COMPUTE ONLY, NOTHING IS STORED. Before screen 16 the server computes and returns
 * the result without storing anything (brief 9.4), so this route has no database access.
 * The decision record goes back sealed in `record`; the phone sends it with the answers
 * when she saves on screen 16 (plan Q2). `record` is null when accounts are turned off.
 * The request body is never logged (see server.ts).
 *
 * Returns ids only; text comes from resource files on the client (CLAUDE.md rule 2).
 * Safety comes first in the response: the client must act on `safety` before anything
 * else (CLAUDE.md rule 5). Topic scores are not returned: the client shows area words,
 * never numbers.
 */
export function registerSnapshotRoutes(
  app: FastifyInstance,
  content: ApiContent,
  records: { key: Uint8Array; now: () => Date } | null,
): void {
  app.post('/v1/snapshot/score', async (request, reply) => {
    const parsed = snapshotScoreRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);

    let result;
    try {
      result = scoreSnapshot(parsed.data as SnapshotInput, content.snapshotRules, content.snapshotSafetyRules);
    } catch (err) {
      if (err instanceof SnapshotInputError) {
        // Engine messages name ids only (statement, topic), never answers.
        throw new HttpError(400, 'invalid_snapshot', err.message);
      }
      throw err;
    }

    reply.header('cache-control', 'no-store');
    return {
      stored: false,
      safety: result.safety,
      rulesVersion: result.rulesVersion,
      topicOrder: result.topicOrder,
      areaWords: result.areaWords,
      herWords: result.herWords,
      mostOften: result.mostOften,
      unanswered: result.unanswered,
      pattern: result.pattern,
      links: result.links,
      framedTopic: result.framedTopic,
      record: records
        ? sealSnapshotRecord(records.key, {
            completedAt: records.now(),
            inputsDigest: snapshotInputsDigest(parsed.data as SnapshotInput),
            result,
          })
        : null,
    };
  });

  /**
   * POST /v1/snapshot/entry: screens 2 (age) and 3 (safety check), brief 8.1.
   * COMPUTE ONLY, NOTHING IS STORED, body not logged. Returns the exit type or null.
   * The client clears local answers on an exit (CLAUDE.md rule 9).
   */
  app.post('/v1/snapshot/entry', async (request, reply) => {
    const parsed = entryRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    let result;
    try {
      const { age, safetyItems } = parsed.data;
      result = checkEntry({ ...(age !== undefined && { age }), ...(safetyItems !== undefined && { safetyItems }) }, content.entryRules);
    } catch (err) {
      if (err instanceof EntryInputError) throw new HttpError(400, 'invalid_entry', err.message);
      throw err;
    }
    reply.header('cache-control', 'no-store');
    return { stored: false, ...result };
  });

  /**
   * POST /v1/snapshot/checks: flow decisions while the Snapshot is still open
   * (screen 6a after Mood, brief 8.2; quiet-place question on screen 11, brief 4.5).
   * COMPUTE ONLY, NOTHING IS STORED, body not logged. Safety first in the response.
   * A null value means the answers so far do not decide it; the client must not guess.
   */
  app.post('/v1/snapshot/checks', async (request, reply) => {
    const parsed = snapshotChecksRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    let result;
    try {
      result = snapshotChecks(parsed.data as PartialSnapshotInput, content.snapshotRules, content.snapshotSafetyRules);
    } catch (err) {
      if (err instanceof SnapshotInputError) throw new HttpError(400, 'invalid_snapshot', err.message);
      throw err;
    }
    reply.header('cache-control', 'no-store');
    return {
      stored: false,
      safety: result.safety,
      rulesVersion: result.rulesVersion,
      askQuietPlace: result.askQuietPlace,
    };
  });
}

/**
 * POST /v1/snapshot: stores the Snapshot in her account (screen 16, brief 9.4). The first route
 * that stores health answers: signed in only, sealed in the vault, body never logged. The same
 * Snapshot sent again answers `alreadySaved` and changes nothing.
 */
export function registerSnapshotSaveRoute(app: FastifyInstance, deps: SnapshotSaveDeps): void {
  const session = requireSession(deps.auth);
  app.post('/v1/snapshot', async (request, reply) => {
    const who = await session(request);
    const parsed = snapshotSaveRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    const { consentTicket, record, chosenTopic, answers, roles, ...extras } = parsed.data;
    reply.header('cache-control', 'no-store');
    try {
      const input = { chosenTopic, answers, roles } as SnapshotInput;
      const { alreadySaved } = await call(() => saveSnapshot(deps, who.pid, { consentTicket, record, input, extras }));
      return { stored: true, alreadySaved };
    } catch (err) {
      if (err instanceof SnapshotSaveError) throw new HttpError(409, err.code, err.message);
      if (err instanceof SnapshotInputError) throw new HttpError(400, 'invalid_snapshot', err.message);
      throw err;
    }
  });
}
