/**
 * Calls to the API. Every Snapshot call is compute-only on the server (nothing stored).
 * Account and sign-in calls (screen 16) are the first that store anything.
 * Requests go to the same origin (/v1/...); in development Vite proxies them.
 */
import type { ScoreResponse, SnapshotDraft, TopicId } from './types.js';

export class ApiError extends Error {
  constructor(
    readonly kind: 'offline' | 'server',
    message: string,
    /** Error code from the API body (for example `consent_required`), when there is one. */
    readonly code?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TIMEOUT_MS = 15_000;

interface PostOptions {
  /** Auth routes send and receive the httpOnly refresh cookie; the Snapshot routes never do. */
  withCookie?: boolean;
  bearer?: string;
}

async function post<T>(path: string, body: unknown, fetchImpl: typeof fetch = fetch, opts: PostOptions = {}): Promise<T> {
  return request<T>('POST', path, body, fetchImpl, opts);
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body: unknown,
  fetchImpl: typeof fetch = fetch,
  opts: PostOptions = {},
): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  try {
    res = await fetchImpl(path, {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      credentials: opts.withCookie ? 'same-origin' : 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('offline', 'network');
  }
  if (!res.ok) {
    let code: string | undefined;
    try {
      const err = (await res.json()) as { error?: unknown };
      if (typeof err.error === 'string') code = err.error;
    } catch {
      // No JSON body.
    }
    throw new ApiError('server', `status ${res.status}`, code, res.status);
  }
  if (res.status === 202 || res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface EntryResponse {
  stored: false;
  entryRulesVersion: string;
  exit: string | null;
}

export interface ChecksResponse {
  stored: false;
  safety: { safetyRulesVersion: string; showSafetyQuestion: boolean | null };
  rulesVersion: string;
  askQuietPlace: boolean | null;
}

export interface ConsentTicketResponse {
  stored: false;
  exit: string | null;
  consentTicket: string | null;
}

/** What screen 16 sends with the sign-in link (brief 9.4). Snapshot answers are not part of it yet. */
export interface Registration {
  email: string;
  consentTicket: string;
  termsTextVersion: string;
  marketing: { given: boolean; textVersion: string };
  reminder: 'morning' | 'evening' | 'none';
  timeZone: string;
}

export interface SessionResponse {
  accessToken: string;
  accessExpiresAt: string;
}

export type VerifyResponse = ({ status: 'signed_in' | 'created' } & SessionResponse) | { status: 'no_account' };

export type ReminderSlot = 'morning' | 'evening' | 'none';
export type ReminderChannel = 'push' | 'email';

/** Reminder settings (brief 6.3, 9.5). localTime is 'HH:MM' in her time zone, null until she sets one. */
export interface ReminderSettings {
  slot: ReminderSlot;
  localTime: string | null;
  channel: ReminderChannel;
  hasPushSubscription: boolean;
}

export type ReminderUpdate = Omit<ReminderSettings, 'hasPushSubscription'>;

/** PushSubscription.toJSON() in the browser. */
export interface PushSubscriptionBody {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export interface Api {
  entry(body: { age?: number; safetyItems?: string[] }): Promise<EntryResponse>;
  checks(body: { chosenTopic: TopicId; answers: SnapshotDraft['answers'] }): Promise<ChecksResponse>;
  score(body: { chosenTopic: TopicId; answers: SnapshotDraft['answers']; roles: string[] }): Promise<ScoreResponse>;
  /** Screen 2: age check plus a signed consent ticket; nothing stored on the server. */
  consentTicket(body: { age: number; healthTextVersion: string }): Promise<ConsentTicketResponse>;
  emailLink(body: { email: string }): Promise<void>;
  verifyLink(body: { token: string; registration?: Registration }): Promise<VerifyResponse>;
  refresh(): Promise<SessionResponse>;
  signOut(): Promise<void>;
  signOutAll(accessToken: string): Promise<void>;
  /** VAPID public key; null when the server has push turned off. */
  pushKey(): Promise<{ publicKey: string | null }>;
  getReminder(accessToken: string): Promise<ReminderSettings>;
  putReminder(accessToken: string, body: ReminderUpdate): Promise<ReminderSettings>;
  pushSubscribe(accessToken: string, body: PushSubscriptionBody): Promise<void>;
  pushUnsubscribe(accessToken: string, body: { endpoint: string }): Promise<void>;
}

export function httpApi(fetchImpl?: typeof fetch): Api {
  return {
    entry: (body) => post('/v1/snapshot/entry', body, fetchImpl),
    checks: (body) => post('/v1/snapshot/checks', body, fetchImpl),
    score: (body) => post('/v1/snapshot/score', body, fetchImpl),
    consentTicket: (body) => post('/v1/consent/ticket', body, fetchImpl),
    emailLink: (body) => post('/v1/auth/email-link', body, fetchImpl),
    verifyLink: (body) => post('/v1/auth/email-link/verify', body, fetchImpl, { withCookie: true }),
    refresh: () => post('/v1/auth/refresh', undefined, fetchImpl, { withCookie: true }),
    signOut: () => post('/v1/auth/sign-out', undefined, fetchImpl, { withCookie: true }),
    signOutAll: (accessToken) => post('/v1/auth/sign-out-all', undefined, fetchImpl, { withCookie: true, bearer: accessToken }),
    pushKey: () => request('GET', '/v1/push/key', undefined, fetchImpl),
    getReminder: (accessToken) => request('GET', '/v1/me/reminder', undefined, fetchImpl, { bearer: accessToken }),
    putReminder: (accessToken, body) => request('PUT', '/v1/me/reminder', body, fetchImpl, { bearer: accessToken }),
    pushSubscribe: (accessToken, body) => post('/v1/push/subscription', body, fetchImpl, { bearer: accessToken }),
    pushUnsubscribe: (accessToken, body) => post('/v1/push/unsubscribe', body, fetchImpl, { bearer: accessToken }),
  };
}
