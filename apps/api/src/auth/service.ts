import type { Kysely } from 'kysely';
import type { IdentityDatabase } from '../db/identity/schema.js';
import { emailHmac, hashToken, newOpaqueToken, sealEmail, signToken, verifyToken, type AuthKeys } from './keys.js';
import type { Mailer } from './mailer.js';

/**
 * Accounts, sign-in links and sessions (brief 9.4, 10.2; plan 3.2, 6.1). Identity database only:
 * nothing here reads or writes the vault, and no health answer passes through it.
 */

/** Operational settings (not product rules: the brief gives no values for these). */
export interface AuthSettings {
  /** How long a screen-2 consent ticket can be used to create the account. */
  consentTicketTtlMs: number;
  /** Lifetime of a sign-in link. */
  signInLinkTtlMs: number;
  /** Short-lived access token (brief 10.2: short sessions with refresh). */
  accessTokenTtlMs: number;
  /** Refresh lifetime, renewed on each refresh (sliding). */
  sessionTtlMs: number;
  /** Sign-in links per email address per hour (brief 10.4: rate limits on email links). */
  signInLinksPerEmailPerHour: number;
  /** Requests per IP per minute on the auth routes. */
  authRoutesPerIpPerMinute: number;
  /** Origin of the PWA, used to build the link in the email. */
  appOrigin: string;
  /** Secure flag on the refresh cookie (off only for http://localhost). */
  secureCookies: boolean;
}

export const defaultAuthSettings: AuthSettings = {
  consentTicketTtlMs: 24 * 3_600_000,
  signInLinkTtlMs: 15 * 60_000,
  accessTokenTtlMs: 15 * 60_000,
  sessionTtlMs: 30 * 24 * 3_600_000,
  signInLinksPerEmailPerHour: 5,
  authRoutesPerIpPerMinute: 10,
  appOrigin: 'http://localhost:5173',
  secureCookies: true,
};

export interface ConsentVersions {
  version: string;
  accepted: Record<'health_data' | 'terms' | 'marketing', string[]>;
}

export interface AuthDeps {
  db: Kysely<IdentityDatabase>;
  keys: AuthKeys;
  mailer: Mailer;
  settings: AuthSettings;
  consentVersions: ConsentVersions;
  now?: () => Date;
}

export type ReminderSlot = 'morning' | 'evening' | 'none';

/** What screen 16 adds to the account; sent with the sign-in link when she opens it. */
export interface Registration {
  /** The address she typed on screen 16. Must be the one the link was sent to. */
  email: string;
  consentTicket: string;
  termsTextVersion: string;
  marketing: { given: boolean; textVersion: string };
  reminder: ReminderSlot;
  timeZone: string;
}

export class AuthError extends Error {
  constructor(
    readonly code:
      | 'invalid_link'
      | 'account_closed'
      | 'consent_required'
      | 'unknown_text_version'
      | 'invalid_time_zone'
      | 'invalid_session'
      | 'other_account',
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const clock = (deps: AuthDeps) => (deps.now ? deps.now() : new Date());

// ---------------------------------------------------------------------------------------------
// Consent ticket (screen 2). Signed and stateless: nothing is stored until the account is
// created on screen 16, so an exit on screen 2 or 3 leaves nothing on the server (CLAUDE.md rule 9).

const TICKET = 'consent_ticket';

export function issueConsentTicket(deps: AuthDeps, healthTextVersion: string): string {
  if (!deps.consentVersions.accepted.health_data.includes(healthTextVersion)) {
    throw new AuthError('unknown_text_version', 'Unknown health-data consent text version');
  }
  const now = clock(deps).getTime();
  return signToken(deps.keys, TICKET, {
    jti: crypto.randomUUID(),
    v: healthTextVersion,
    iat: now,
    exp: now + deps.settings.consentTicketTtlMs,
  });
}

interface Ticket {
  id: string;
  healthTextVersion: string;
  givenAt: Date;
  expiresAt: Date;
}

function readTicket(deps: AuthDeps, token: string): Ticket {
  const c = verifyToken(deps.keys, TICKET, token);
  if (!c || typeof c.jti !== 'string' || typeof c.v !== 'string' || typeof c.iat !== 'number' || typeof c.exp !== 'number') {
    throw new AuthError('consent_required', 'No valid screen-2 consent');
  }
  if (c.exp <= clock(deps).getTime()) throw new AuthError('consent_required', 'Screen-2 consent has expired');
  if (!deps.consentVersions.accepted.health_data.includes(c.v)) {
    throw new AuthError('consent_required', 'Screen-2 consent text is no longer current');
  }
  return { id: c.jti, healthTextVersion: c.v, givenAt: new Date(c.iat), expiresAt: new Date(c.exp) };
}

/**
 * May this Snapshot be stored in this account (screen 16)? Checks that her health-data consent
 * still stands, and that the Snapshot's screen-2 ticket was not used by another account: on a
 * shared phone, answers waiting to be sent must never land in someone else's account.
 *
 * `usedForThisAccount` is false when she already had an account and saved with a new ticket.
 */
export async function checkSaveConsent(deps: AuthDeps, pid: string, token: string): Promise<{ usedForThisAccount: boolean }> {
  const c = verifyToken(deps.keys, TICKET, token);
  if (!c || typeof c.jti !== 'string') throw new AuthError('consent_required', 'No valid screen-2 consent');
  const used = await deps.db.selectFrom('consent_ticket').select('used_by_pid').where('id', '=', c.jti).executeTakeFirst();
  // An unused ticket must still be valid; a used one did its job when the account was created.
  if (!used) readTicket(deps, token);
  else if (used.used_by_pid !== pid) throw new AuthError('other_account', 'This Snapshot belongs to another account');
  const consent = await deps.db
    .selectFrom('consent_current')
    .select('state')
    .where('pid', '=', pid)
    .where('type', '=', 'health_data')
    .executeTakeFirst();
  if (consent?.state !== 'given') throw new AuthError('consent_required', 'Health-data consent is withdrawn');
  return { usedForThisAccount: used !== undefined };
}

// ---------------------------------------------------------------------------------------------
// Sign-in links

/**
 * Creates a sign-in link and sends it. The answer to the caller is the same whether or not an
 * account exists and whether or not the per-email limit was hit, so the route reveals nothing.
 */
export async function requestSignInLink(deps: AuthDeps, email: string): Promise<{ sent: boolean }> {
  const now = clock(deps);
  const hmac = emailHmac(deps.keys, email);
  const since = new Date(now.getTime() - 3_600_000);
  const { count } = await deps.db
    .selectFrom('email_link_token')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('purpose', '=', 'sign_in')
    .where('email_hmac', '=', hmac)
    .where('created_at', '>', since)
    .executeTakeFirstOrThrow();
  if (Number(count) >= deps.settings.signInLinksPerEmailPerHour) return { sent: false };

  const token = newOpaqueToken();
  await deps.db
    .insertInto('email_link_token')
    .values({
      token_hash: hashToken(token),
      purpose: 'sign_in',
      email_hmac: hmac,
      created_at: now,
      expires_at: new Date(now.getTime() + deps.settings.signInLinkTtlMs),
    })
    .execute();
  // Fragment, not query: the token never reaches a server log or the static host.
  const url = `${deps.settings.appOrigin}/#signin=${token}`;
  await deps.mailer.sendSignInLink(email.trim(), url);
  return { sent: true };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export type SignInResult =
  | { status: 'signed_in' | 'created'; session: IssuedSession }
  | { status: 'no_account' };

/**
 * Opens a sign-in link (single use). Three outcomes:
 * - an account exists for the address: signed in (any registration sent along is ignored);
 * - no account, and screen 16 sent a registration with a valid screen-2 ticket: the account is
 *   created with its consents and reminder choice, then signed in;
 * - no account and no registration ("Already started? Sign in" for an unknown address):
 *   `no_account`, and the client starts at screen 2. No route creates an account without it.
 */
export async function redeemSignInLink(deps: AuthDeps, token: string, registration?: Registration): Promise<SignInResult> {
  const now = clock(deps);
  // Check what can be checked before the link is used up, so a bad request does not burn it.
  if (registration) checkRegistration(deps, registration);

  let q = deps.db
    .updateTable('email_link_token')
    .set({ used_at: now })
    .where('token_hash', '=', hashToken(token))
    .where('purpose', '=', 'sign_in')
    .where('used_at', 'is', null)
    .where('expires_at', '>', now);
  // A registration is for the address the link was sent to, never another one.
  if (registration) q = q.where('email_hmac', '=', emailHmac(deps.keys, registration.email));
  const used = await q.returning('email_hmac').executeTakeFirst();
  if (!used?.email_hmac) throw new AuthError('invalid_link', 'This link has expired or was already used');

  const existing = await deps.db
    .selectFrom('app_user')
    .select(['pid', 'deletion_requested_at'])
    .where('email_hmac', '=', used.email_hmac)
    .executeTakeFirst();
  // Brief 12.1 #9: after deletion she can't sign in (and no new account takes the address
  // until the old row is gone).
  if (existing?.deletion_requested_at) throw new AuthError('account_closed', 'This account is being deleted');
  if (existing) return { status: 'signed_in', session: await startSession(deps, existing.pid) };
  if (!registration) return { status: 'no_account' };

  const pid = await createAccount(deps, registration);
  return { status: 'created', session: await startSession(deps, pid) };
}

/**
 * Screen 16: one transaction creates the user, the screen-2 consent (from the ticket), the terms
 * consent, the marketing consent if ticked, and the reminder choice. The identity database
 * refuses an account without the screen-2 and terms consents (trigger in 0001_init.sql).
 *
 * No Snapshot answer passes through here: the phone sends them right after, to POST /v1/snapshot
 * (src/snapshot/service.ts).
 */
async function createAccount(deps: AuthDeps, r: Registration): Promise<string> {
  const ticket = checkRegistration(deps, r);
  const now = clock(deps);
  return deps.db.transaction().execute(async (tx) => {
    const ticketTaken = await tx.selectFrom('consent_ticket').select('id').where('id', '=', ticket.id).executeTakeFirst();
    if (ticketTaken) throw new AuthError('consent_required', 'This screen-2 consent was already used');
    const { pid } = await tx
      .insertInto('app_user')
      .values({
        sign_in_method: 'email',
        email_enc: sealEmail(deps.keys, r.email),
        email_hmac: emailHmac(deps.keys, r.email),
        time_zone: r.timeZone,
        created_at: now,
      })
      .returning('pid')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('consent_ticket')
      .values({
        id: ticket.id,
        health_text_version: ticket.healthTextVersion,
        given_at: ticket.givenAt,
        expires_at: ticket.expiresAt,
        used_at: now,
        used_by_pid: pid,
      })
      .execute();
    await tx
      .insertInto('consent')
      .values([
        // Screen 2: when she ticked it, not when she saved.
        { pid, type: 'health_data', state: 'given', text_version: ticket.healthTextVersion, at: ticket.givenAt, ticket_id: ticket.id },
        { pid, type: 'terms', state: 'given', text_version: r.termsTextVersion, at: now },
        ...(r.marketing.given
          ? [{ pid, type: 'marketing' as const, state: 'given' as const, text_version: r.marketing.textVersion, at: now }]
          : []),
      ])
      .execute();
    // Channel: push first, email when push is not allowed or not delivered (brief 6.3). Push
    // permission is asked later, after she picks a time; the scheduler falls back to email.
    await tx.insertInto('reminder').values({ pid, slot: r.reminder, local_time: null, channel: 'push', updated_at: now }).execute();
    return pid;
  });
}

function checkRegistration(deps: AuthDeps, r: Registration): Ticket {
  const ticket = readTicket(deps, r.consentTicket);
  const accepted = deps.consentVersions.accepted;
  if (!accepted.terms.includes(r.termsTextVersion)) throw new AuthError('unknown_text_version', 'Unknown terms text version');
  if (r.marketing.given && !accepted.marketing.includes(r.marketing.textVersion)) {
    throw new AuthError('unknown_text_version', 'Unknown marketing text version');
  }
  if (!isValidTimeZone(r.timeZone)) throw new AuthError('invalid_time_zone', 'Unknown time zone');
  return ticket;
}

// ---------------------------------------------------------------------------------------------
// Sessions: an auth_session row holds the hash of a long refresh token (httpOnly cookie); the
// client keeps a short signed access token in memory. Every authenticated request also checks
// that the session row is still live, so signing out (or out everywhere) takes effect at once.

const ACCESS = 'access';

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export async function startSession(deps: AuthDeps, pid: string): Promise<IssuedSession> {
  const now = clock(deps);
  const refreshToken = newOpaqueToken();
  const refreshExpiresAt = new Date(now.getTime() + deps.settings.sessionTtlMs);
  const row = await deps.db
    .insertInto('auth_session')
    .values({ pid, refresh_hash: hashToken(refreshToken), created_at: now, last_used_at: now, expires_at: refreshExpiresAt })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { sessionId: row.id, refreshToken, refreshExpiresAt, ...accessFor(deps, row.id, pid, now) };
}

function accessFor(deps: AuthDeps, sessionId: string, pid: string, now: Date) {
  const accessExpiresAt = new Date(now.getTime() + deps.settings.accessTokenTtlMs);
  return { accessToken: signToken(deps.keys, ACCESS, { sid: sessionId, pid, exp: accessExpiresAt.getTime() }), accessExpiresAt };
}

/** Swaps a refresh token for a new one (rotation) and a new access token. */
export async function refreshSession(deps: AuthDeps, refreshToken: string): Promise<IssuedSession> {
  const now = clock(deps);
  const next = newOpaqueToken();
  const refreshExpiresAt = new Date(now.getTime() + deps.settings.sessionTtlMs);
  const row = await deps.db
    .updateTable('auth_session')
    .set({ refresh_hash: hashToken(next), last_used_at: now, expires_at: refreshExpiresAt })
    .where('refresh_hash', '=', hashToken(refreshToken))
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', now)
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom('app_user')
          .select('pid')
          .whereRef('app_user.pid', '=', 'auth_session.pid')
          .where('deletion_requested_at', 'is', null),
      ),
    )
    .returning(['id', 'pid'])
    .executeTakeFirst();
  if (!row) throw new AuthError('invalid_session', 'Session has ended');
  return { sessionId: row.id, refreshToken: next, refreshExpiresAt, ...accessFor(deps, row.id, row.pid, now) };
}

export interface SessionPrincipal {
  sessionId: string;
  pid: string;
}

/** Checks an access token and that its session is still live. */
export async function authenticate(deps: AuthDeps, accessToken: string): Promise<SessionPrincipal> {
  const c = verifyToken(deps.keys, ACCESS, accessToken);
  const now = clock(deps);
  if (!c || typeof c.sid !== 'string' || typeof c.pid !== 'string' || typeof c.exp !== 'number' || c.exp <= now.getTime()) {
    throw new AuthError('invalid_session', 'Not signed in');
  }
  const live = await deps.db
    .selectFrom('auth_session')
    .select('id')
    .where('id', '=', c.sid)
    .where('pid', '=', c.pid)
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', now)
    .executeTakeFirst();
  if (!live) throw new AuthError('invalid_session', 'Not signed in');
  return { sessionId: c.sid, pid: c.pid };
}

/** Sign out on this device. Unknown or already-ended tokens are ignored. */
export async function revokeByRefreshToken(deps: AuthDeps, refreshToken: string): Promise<void> {
  await deps.db
    .updateTable('auth_session')
    .set({ revoked_at: clock(deps) })
    .where('refresh_hash', '=', hashToken(refreshToken))
    .where('revoked_at', 'is', null)
    .execute();
}

/** Sign out on all devices (brief 10.2). */
export async function revokeAllSessions(deps: AuthDeps, pid: string): Promise<number> {
  const res = await deps.db
    .updateTable('auth_session')
    .set({ revoked_at: clock(deps) })
    .where('pid', '=', pid)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  return Number(res.numUpdatedRows);
}
