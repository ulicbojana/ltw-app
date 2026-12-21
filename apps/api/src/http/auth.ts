import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkEntry, EntryInputError, type EntryRules } from '@ltw/engine';
import {
  authenticate,
  AuthError,
  issueConsentTicket,
  redeemSignInLink,
  refreshSession,
  requestSignInLink,
  revokeAllSessions,
  revokeByRefreshToken,
  type AuthDeps,
  type IssuedSession,
  type SessionPrincipal,
} from '../auth/service.js';
import { HttpError } from './errors.js';

/**
 * Account and sign-in routes (brief 9.4, 10.2; plan 3.2, 6.1).
 *
 * Bodies are never logged (server.ts), and nothing here echoes an email address or token back.
 * Every route has its own, stricter per-IP limit on top of the global one (brief 10.4).
 */

export const REFRESH_COOKIE = 'ltw_refresh';
/** The refresh cookie is sent only to the auth routes. */
const REFRESH_COOKIE_PATH = '/v1/auth';

const versionString = z.string().min(1).max(64);
/** Spaces around a typed address are dropped; anything else must be a valid address. */
const emailString = z.string().trim().pipe(z.email().max(254));

export const consentTicketRequest = z.strictObject({
  age: z.number().int().min(0).max(150),
  healthTextVersion: versionString,
});

export const emailLinkRequest = z.strictObject({
  email: emailString,
});

export const registrationSchema = z.strictObject({
  email: emailString,
  consentTicket: z.string().min(1).max(2048),
  termsTextVersion: versionString,
  marketing: z.strictObject({ given: z.boolean(), textVersion: versionString }),
  reminder: z.enum(['morning', 'evening', 'none']),
  timeZone: z.string().min(1).max(64),
});

export const verifyRequest = z.strictObject({
  token: z.string().min(16).max(256),
  registration: registrationSchema.optional(),
});

function invalid(error: z.ZodError): never {
  const fields = error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
  throw new HttpError(400, 'invalid_request', 'Request does not match the schema', { fields });
}

const STATUS: Record<AuthError['code'], number> = {
  invalid_link: 400,
  account_closed: 403,
  consent_required: 409,
  unknown_text_version: 400,
  invalid_time_zone: 400,
  invalid_session: 401,
  other_account: 409,
};

/** Runs a service call and turns AuthError into a safe HTTP error. */
export async function call<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AuthError) throw new HttpError(STATUS[err.code], err.code, err.message);
    throw err;
  }
}

function setRefreshCookie(reply: FastifyReply, deps: AuthDeps, session: IssuedSession): void {
  reply.setCookie(REFRESH_COOKIE, session.refreshToken, {
    httpOnly: true,
    secure: deps.settings.secureCookies,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    expires: session.refreshExpiresAt,
  });
}

function clearRefreshCookie(reply: FastifyReply, deps: AuthDeps): void {
  reply.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: deps.settings.secureCookies, sameSite: 'strict', path: REFRESH_COOKIE_PATH });
}

/** Body sent to the client for a new session. The refresh token only travels in the cookie. */
function sessionBody(session: IssuedSession) {
  return { accessToken: session.accessToken, accessExpiresAt: session.accessExpiresAt.toISOString() };
}

/** Bearer access token → live session, or 401. */
export function requireSession(deps: AuthDeps) {
  return async (request: FastifyRequest): Promise<SessionPrincipal> => {
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
    if (!token) throw new HttpError(401, 'invalid_session', 'Not signed in');
    return call(() => authenticate(deps, token));
  };
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps, entryRules: EntryRules): void {
  const limited = { config: { rateLimit: { max: deps.settings.authRoutesPerIpPerMinute, timeWindow: 60_000 } } };
  const session = requireSession(deps);

  /**
   * POST /v1/consent/ticket — screen 2 (brief 9.4). Runs the age check (brief 8.1) and, when she
   * may continue, returns a signed ticket that proves she ticked the health-data consent with
   * this text version. NOTHING IS STORED: the ticket is written to the database only when the
   * account is created on screen 16, so an exit on screen 2 or 3 leaves no trace (rule 9).
   */
  app.post('/v1/consent/ticket', limited, async (request, reply) => {
    const parsed = consentTicketRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    let exit: string | null;
    try {
      ({ exit } = checkEntry({ age: parsed.data.age }, entryRules));
    } catch (err) {
      if (err instanceof EntryInputError) throw new HttpError(400, 'invalid_entry', err.message);
      throw err;
    }
    reply.header('cache-control', 'no-store');
    if (exit) return { stored: false, exit, consentTicket: null };
    const consentTicket = await call(() => issueConsentTicket(deps, parsed.data.healthTextVersion));
    return { stored: false, exit: null, consentTicket };
  });

  /**
   * POST /v1/auth/email-link — sends a sign-in link (screen 16 and "Already started? Sign in").
   * Always 202 with the same body: it never tells whether the address has an account.
   */
  app.post('/v1/auth/email-link', limited, async (request, reply) => {
    const parsed = emailLinkRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    await requestSignInLink(deps, parsed.data.email);
    reply.header('cache-control', 'no-store');
    return reply.status(202).send({ accepted: true });
  });

  /**
   * POST /v1/auth/email-link/verify — opens the link. With `registration` (screen 16) and no
   * account yet, creates the account. Returns `no_account` when there is neither: the client
   * then starts at screen 2 (every route into a new account passes screen 2, brief 9.4).
   */
  app.post('/v1/auth/email-link/verify', limited, async (request, reply) => {
    const parsed = verifyRequest.safeParse(request.body);
    if (!parsed.success) invalid(parsed.error);
    const { token, registration } = parsed.data;
    const result = await call(() => redeemSignInLink(deps, token, registration));
    reply.header('cache-control', 'no-store');
    if (result.status === 'no_account') return { status: 'no_account' };
    setRefreshCookie(reply, deps, result.session);
    return { status: result.status, ...sessionBody(result.session) };
  });

  /** POST /v1/auth/refresh — new access token from the refresh cookie (rotated). */
  app.post('/v1/auth/refresh', limited, async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    reply.header('cache-control', 'no-store');
    if (!token) throw new HttpError(401, 'invalid_session', 'Not signed in');
    try {
      const s = await call(() => refreshSession(deps, token));
      setRefreshCookie(reply, deps, s);
      return sessionBody(s);
    } catch (err) {
      clearRefreshCookie(reply, deps);
      throw err;
    }
  });

  /** POST /v1/auth/sign-out — ends this device's session. */
  app.post('/v1/auth/sign-out', limited, async (request, reply) => {
    const token = request.cookies[REFRESH_COOKIE];
    if (token) await revokeByRefreshToken(deps, token);
    clearRefreshCookie(reply, deps);
    return reply.status(204).send();
  });

  /** POST /v1/auth/sign-out-all — ends every session of this account (brief 10.2, settings). */
  app.post('/v1/auth/sign-out-all', limited, async (request, reply) => {
    const who = await session(request);
    await revokeAllSessions(deps, who.pid);
    clearRefreshCookie(reply, deps);
    return reply.status(204).send();
  });

  /** GET /v1/me — who is signed in. No email, no answers. */
  app.get('/v1/me', async (request, reply) => {
    const who = await session(request);
    const user = await deps.db
      .selectFrom('app_user')
      .select(['sign_in_method', 'plan', 'time_zone', 'created_at'])
      .where('pid', '=', who.pid)
      .executeTakeFirstOrThrow();
    reply.header('cache-control', 'no-store');
    return { signInMethod: user.sign_in_method, plan: user.plan, timeZone: user.time_zone, createdAt: user.created_at };
  });
}
