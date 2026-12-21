import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import type { AuthDeps } from '../auth/service.js';
import { registerAuthRoutes } from './auth.js';
import { loadContent, type ApiContent } from './content.js';
import { HttpError } from './errors.js';
import { registerSnapshotRoutes, registerSnapshotSaveRoute } from './snapshot.js';
import { snapshotRecordKey } from '../snapshot/record.js';
import { registerReminderRoutes, type PushSettings } from './reminders.js';
import { registerCheckinRoutes } from './checkin.js';
import type { CheckinDeps } from '../checkin/service.js';

export interface ServerOptions {
  content?: ApiContent;
  /** Fastify logger option; tests pass a stream to check what gets logged. */
  logger?: FastifyServerOptions['logger'];
  /** Requests per IP per minute on unauthenticated routes. Operational setting, not brief data. */
  rateLimitPerMinute?: number;
  /** Set when running behind a proxy so the per-IP limit sees the real client IP. */
  trustProxy?: FastifyServerOptions['trustProxy'];
  /**
   * Identity database, keys, mailer and settings for accounts and sign-in. Without it the
   * account routes are not registered (the Snapshot routes need no database).
   */
  auth?: Omit<AuthDeps, 'consentVersions'>;
  /** Web Push (VAPID public key). Without it the phone is told push is off and reminders go by email. */
  push?: PushSettings;
  /**
   * Vault database and keyring for saving the Snapshot (screen 16) and the check-in (brief 6).
   * Needs `auth` too. Without it those routes are not registered. Content comes from `content`.
   */
  vault?: Omit<CheckinDeps, 'identity' | 'content' | 'now'>;
}

/** Largest request body accepted. A full Snapshot is well under 2 KB. */
const BODY_LIMIT_BYTES = 16 * 1024;

/**
 * Builds the API. Logging rules (CLAUDE.md rule 7, plan 10): request and response
 * bodies are never logged, and a request is logged as method + route + status only
 * (no IP, no query string, no headers).
 */
export async function buildServer(opts: ServerOptions = {}): Promise<FastifyInstance> {
  const content = opts.content ?? loadContent();
  const app = Fastify({
    logger: opts.logger ?? true,
    bodyLimit: BODY_LIMIT_BYTES,
    trustProxy: opts.trustProxy ?? false,
    // Fastify's own request lines include the client IP; ours below do not.
    logController: new LogController({ disableRequestLogging: true }),
  });

  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      { method: request.method, route: request.routeOptions.url ?? 'unknown', statusCode: reply.statusCode, ms: Math.round(reply.elapsedTime) },
      'request',
    );
  });

  await app.register(rateLimit, {
    max: opts.rateLimitPerMinute ?? 60,
    timeWindow: 60_000,
  });

  await app.register(cookie);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.code, message: err.message, ...err.details });
    }
    const status = typeof (err as { statusCode?: unknown }).statusCode === 'number' ? (err as { statusCode: number }).statusCode : 500;
    if (status < 500) {
      // Fastify client errors (bad JSON, body too large, rate limit, wrong content type).
      // Their messages can quote the body (e.g. JSON parse errors), so only the code goes out.
      const code = (err as { code?: unknown }).code;
      return reply.status(status).send({ error: typeof code === 'string' ? code : 'bad_request' });
    }
    // Log the error itself, never the request body.
    request.log.error({ err: { name: (err as Error).name, message: (err as Error).message, stack: (err as Error).stack } }, 'unhandled error');
    return reply.status(500).send({ error: 'internal_error' });
  });

  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'not_found' }));

  app.get('/health', async () => ({ ok: true }));
  // The decision record is sealed with a key derived from the sign-in keys; without accounts there is nothing to save it to.
  registerSnapshotRoutes(app, content, opts.auth ? { key: snapshotRecordKey(opts.auth.keys), now: opts.auth.now ?? (() => new Date()) } : null);
  if (opts.auth) {
    const deps = { ...opts.auth, consentVersions: content.consentVersions };
    registerAuthRoutes(app, deps, content.entryRules);
    registerReminderRoutes(app, deps, opts.push ?? { vapidPublicKey: null });
    if (opts.vault) {
      registerSnapshotSaveRoute(app, { auth: deps, ...opts.vault, content });
      registerCheckinRoutes(app, deps, {
        ...opts.vault,
        identity: opts.auth.db,
        content,
        ...(opts.auth.now ? { now: opts.auth.now } : {}),
      });
    }
  }

  return app;
}
