import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthDeps } from '../auth/service.js';
import { deletePushSubscription, getReminder, savePushSubscription, updateReminder } from '../reminders/service.js';
import { HttpError } from './errors.js';
import { requireSession } from './auth.js';

/**
 * Reminder settings and Web Push subscriptions (brief 6.3, 9.5). Signed-in routes only.
 * Bodies are never logged (server.ts); the push endpoint is never echoed back or logged.
 */

export interface PushSettings {
  /** VAPID public key for the phone (base64url, 65-byte P-256 point); null = push not configured. */
  vapidPublicKey: string | null;
}

/** 'HH:MM', 24-hour, in her time zone. */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const reminderUpdateRequest = z.strictObject({
  slot: z.enum(['morning', 'evening', 'none']),
  localTime: hhmm.nullable(),
  channel: z.enum(['push', 'email']),
});

function base64urlBytes(len: number, first?: number) {
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+={0,2}$/)
    .max(200)
    .refine((v) => {
      const b = Buffer.from(v, 'base64url');
      return b.byteLength === len && (first === undefined || b[0] === first);
    });
}

/** What PushSubscription.toJSON() gives in the browser. */
export const pushSubscriptionRequest = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  // expirationTime is part of toJSON(); not stored.
  expirationTime: z.number().nullable().optional(),
  keys: z.strictObject({
    p256dh: base64urlBytes(65, 4),
    auth: base64urlBytes(16),
  }),
});

export const pushUnsubscribeRequest = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
});

function invalid(error: z.ZodError): never {
  const fields = error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
  throw new HttpError(400, 'invalid_request', 'Request does not match the schema', { fields });
}

export function registerReminderRoutes(app: FastifyInstance, deps: AuthDeps, push: PushSettings): void {
  const session = requireSession(deps);
  const now = () => (deps.now ? deps.now() : new Date());

  /** GET /v1/push/key — the VAPID public key the browser subscribes with (not secret); null when push is off. */
  app.get('/v1/push/key', async () => ({ publicKey: push.vapidPublicKey }));

  /** GET /v1/me/reminder — her reminder settings (brief 9.5). */
  app.get('/v1/me/reminder', async (request, reply) => {
    const who = await session(request);
    reply.header('cache-control', 'no-store');
    return getReminder(deps.db, who.pid);
  });

  /** PUT /v1/me/reminder — Morning · Evening · No thanks, exact time, push or email (brief 9.5). */
  app.put('/v1/me/reminder', async (request, reply) => {
    const who = await session(request);
    const parsed = reminderUpdateRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    reply.header('cache-control', 'no-store');
    return updateReminder(deps.db, who.pid, parsed.data, now());
  });

  /** POST /v1/push/subscription — stores this browser's push subscription. */
  app.post('/v1/push/subscription', async (request, reply) => {
    const who = await session(request);
    if (!push.vapidPublicKey) throw new HttpError(409, 'push_not_configured', 'Push is not configured');
    const parsed = pushSubscriptionRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    const { endpoint, keys } = parsed.data;
    await savePushSubscription(deps.db, who.pid, { endpoint, p256dh: keys.p256dh, auth: keys.auth }, now());
    return reply.status(204).send();
  });

  /** POST /v1/push/unsubscribe — removes this browser's subscription. */
  app.post('/v1/push/unsubscribe', async (request, reply) => {
    const who = await session(request);
    const parsed = pushUnsubscribeRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    await deletePushSubscription(deps.db, who.pid, parsed.data.endpoint);
    return reply.status(204).send();
  });
}
