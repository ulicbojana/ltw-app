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
 * the result without storing anything (brief 9.4). Whether a decision log should be
 * written before an account exists is open question Q2 (plan section 12); until it is
 * decided this route has no database access at all and writes no log entry.
 * The request body is never logged (see server.ts).
 *
 * Returns ids only; text comes from resource files on the client (CLAUDE.md rule 2).
 * Safety comes first in the response: the client must act on `safety` before anything
 * else (CLAUDE.md rule 5). Topic scores are not returned: the client shows area words,
 * never numbers.
 */
export function registerSnapshotRoutes(app: FastifyInstance, content: ApiContent): void {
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
      unanswered: result.unanswered,
      pattern: result.pattern,
      links: result.links,
      framedTopic: result.framedTopic,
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
