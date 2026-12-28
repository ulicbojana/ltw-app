import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isLocalDate, TOPIC_IDS, UNUSUAL_REPORTS } from '@ltw/engine';
import type { AuthDeps } from '../auth/service.js';
import {
  CheckinError,
  closeWarning,
  getTodayCheckin,
  openWarnings,
  recordSafetyQuestion,
  reportUnusual,
  saveCheckin,
  type CheckinDeps,
} from '../checkin/service.js';
import { requireSession } from './auth.js';
import { HttpError } from './errors.js';

/**
 * Daily check-in (screen 19), after check-in (20), warnings and screen 21 (brief 6, 8.3, 8.4).
 * Signed-in routes only. Bodies are never logged (server.ts), and no error echoes an answer.
 * Every response is `no-store`.
 */

const id = z.string().min(1).max(64);
const timeZone = z.string().min(1).max(64);

export const checkinAnswersSchema = z.strictObject({
  dayRating: id,
  tried: id,
  barrier: id.nullable().optional(),
  topicAnswer: id,
  wakings: id.nullable().optional(),
  reasons: z.array(id).max(20).optional(),
  cardAnswer: id.nullable().optional(),
  otherTopics: z.array(z.strictObject({ topic: z.enum(TOPIC_IDS as [string, ...string[]]), answer: id })).max(4).optional(),
  unusualBleeding: z.boolean().optional(),
  unusualReport: z.enum(UNUSUAL_REPORTS as [string, ...string[]]).nullable().optional(),
});

export const checkinSaveRequest = z.strictObject({
  clientId: z.uuid(),
  timeZone,
  /** Opened from a reminder (analytics event checkin_completed; not stored with the answers). */
  fromReminder: z.boolean().optional(),
  answers: checkinAnswersSchema,
});

/** What is recorded about 6a: that she answered, and whether the crisis screen opened. Never the answer. */
export const safetyQuestionRequest = z.strictObject({ crisisShown: z.boolean() });

export const unusualRequest = z.strictObject({
  report: z.enum(UNUSUAL_REPORTS as [string, ...string[]]),
  timeZone,
  fromCheckin: z.boolean(),
});

const localDateParam = z.strictObject({ localDate: z.string().refine(isLocalDate) });

function invalid(error: z.ZodError): never {
  const fields = error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
  throw new HttpError(400, 'invalid_request', 'Request does not match the schema', { fields });
}

const STATUS: Record<CheckinError['code'], number> = {
  no_step: 409,
  invalid_time_zone: 400,
  invalid_date: 400,
  invalid_answers: 400,
  client_id_conflict: 409,
  no_checkin: 404,
  unknown_warning: 404,
};

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof CheckinError) {
      // The field name only (for example "reasons"), never the submitted value.
      throw new HttpError(STATUS[err.code], err.code, err.message, err.field ? { field: err.field } : undefined);
    }
    throw err;
  }
}

export function registerCheckinRoutes(app: FastifyInstance, auth: AuthDeps, deps: CheckinDeps): void {
  const session = requireSession(auth);

  /** GET /v1/checkin/today?timeZone=Asia/Manila — today's questions and, if saved, her answers. */
  app.get('/v1/checkin/today', async (request, reply) => {
    const who = await session(request);
    const q = z.strictObject({ timeZone }).safeParse(request.query);
    if (!q.success) invalid(q.error);
    reply.header('cache-control', 'no-store');
    return call(() => getTodayCheckin(deps, who.pid, q.data.timeZone));
  });

  /** PUT /v1/checkin/:localDate — save or edit; returns safety first, then pattern and offer. */
  app.put('/v1/checkin/:localDate', async (request, reply) => {
    const who = await session(request);
    const p = localDateParam.safeParse(request.params);
    if (!p.success) invalid(p.error);
    const b = checkinSaveRequest.safeParse(request.body);
    if (!b.success) invalid(b.error);
    reply.header('cache-control', 'no-store');
    const { clientId, timeZone: tz, answers } = b.data;
    return call(() => saveCheckin(deps, who.pid, p.data.localDate, { clientId, timeZone: tz, answers: answers as never }));
  });

  /** POST /v1/checkin/:localDate/safety-question — she answered 6a in the check-in (brief 8.3); the answer itself is not sent. */
  app.post('/v1/checkin/:localDate/safety-question', async (request, reply) => {
    const who = await session(request);
    const p = localDateParam.safeParse(request.params);
    if (!p.success) invalid(p.error);
    const b = safetyQuestionRequest.safeParse(request.body);
    if (!b.success) invalid(b.error);
    reply.header('cache-control', 'no-store');
    await call(() => recordSafetyQuestion(deps, who.pid, p.data.localDate, b.data.crisisShown));
    return reply.status(204).send();
  });

  /** GET /v1/warnings — warnings still open in the account. */
  app.get('/v1/warnings', async (request, reply) => {
    const who = await session(request);
    reply.header('cache-control', 'no-store');
    return { warnings: await openWarnings(deps, who.pid) };
  });

  /** POST /v1/warnings/:warning/close — she closed a warning. */
  app.post('/v1/warnings/:warning/close', async (request, reply) => {
    const who = await session(request);
    const p = z.strictObject({ warning: id }).safeParse(request.params);
    if (!p.success) invalid(p.error);
    await call(() => closeWarning(deps, who.pid, p.data.warning));
    return reply.status(204).send();
  });

  /** POST /v1/unusual — screen 21 (brief 8.4). Stores a safety event only. */
  app.post('/v1/unusual', async (request, reply) => {
    const who = await session(request);
    const b = unusualRequest.safeParse(request.body);
    if (!b.success) invalid(b.error);
    await call(() => reportUnusual(deps, who.pid, b.data as never));
    return reply.status(204).send();
  });
}
