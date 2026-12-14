import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { scoreSnapshot, SnapshotInputError, type SnapshotInput } from '@ltw/engine';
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
    if (!parsed.success) {
      // Paths and codes only: never echo submitted values.
      const fields = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
      throw new HttpError(400, 'invalid_request', 'Request does not match the schema', { fields });
    }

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
}
