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
  safety: {
    safetyRulesVersion: string;
    showSafetyQuestion: boolean | null;
    /** [PROVISIONAL] What "Close" on the crisis screen leads to after 6a "Yes". */
    onCloseAfterYes: 'calm_end' | 'result_without_step';
  };
  rulesVersion: string;
  askQuietPlace: boolean | null;
}

export interface ConsentTicketResponse {
  stored: false;
  exit: string | null;
  consentTicket: string | null;
}

/** What screen 16 sends with the sign-in link (brief 9.4). The answers follow in `saveSnapshot`. */
export interface Registration {
  email: string;
  consentTicket: string;
  termsTextVersion: string;
  marketing: { given: boolean; textVersion: string };
  reminder: 'morning' | 'evening' | 'none';
  timeZone: string;
}

type FitsLife = { minutes: number; energy: string; quietPlace: boolean | null };

export interface ScoreBody {
  chosenTopic: TopicId;
  answers: SnapshotDraft['answers'];
  roles: string[];
  step?: { treatments: string[]; tried: SnapshotDraft['tried']; fitsLife: FitsLife; rejected: SnapshotDraft['rejected'] };
}

/** The Snapshot stored in her account (screen 16): answers, screens 9-11 and the sealed decision record. */
export interface SnapshotSaveBody {
  consentTicket: string;
  record: string;
  chosenTopic: TopicId;
  answers: SnapshotDraft['answers'];
  roles: string[];
  periods: string;
  treatments: string[];
  tried: SnapshotDraft['tried'];
  fitsLife: FitsLife;
  rejected: SnapshotDraft['rejected'];
  /** No step in this session (after 6a "Yes", brief 8.2). */
  withoutStep?: boolean;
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

// ---- Daily check-in (brief 6.1, 8.3, 8.4) ----

export type TopicName = 'sleep' | 'mood' | 'focus' | 'body';

/** Today's questions, as ids (labels come from resources/en/checkin.json). */
export interface CheckinForm {
  localDate: string;
  dayNumber: number;
  topic: TopicName;
  cardId: string;
  /** Card title from the server's card data; null when the card is gone from it. */
  cardTitle: string | null;
  triedWhen: 'yesterday' | 'last_night';
  dayRating: string[];
  tried: string[];
  barrierWhenTried: string;
  barriers: string[];
  topicOptions: string[];
  wakings: { options: string[]; reasonsFromValue: number } | null;
  reasons: string[];
  cardQuestion: { timing: 'next' | 'day3' | 'week'; options: string[]; question: string; labels: string[] | null } | null;
  otherTopics: TopicName[];
  otherTopicOptions: Partial<Record<TopicName, string[]>>;
  extras: string[];
}

export type UnusualReport = 'bleeding' | 'lump' | 'weight_loss' | 'something_else';

export interface CheckinAnswers {
  dayRating?: string;
  tried?: string;
  barrier?: string | null;
  topicAnswer?: string;
  wakings?: string | null;
  reasons?: string[];
  cardAnswer?: string | null;
  otherTopics?: { topic: TopicName; answer: string }[];
  unusualBleeding?: boolean;
  unusualReport?: UnusualReport | null;
}

/** The one rule the phone runs itself, offline (plan Q3): "Very low" N days in a row → 6a. */
export interface OfflineSafety {
  safetyRulesVersion: string;
  veryLowStreak: { warning: string; dayRatingAtMost: number; length: number; withinDays: number; askSafetyQuestion: boolean; safetyQuestionRepeatDays: number };
  /** Her last check-ins: date and day rating (index into the form's dayRating list). */
  recent: { localDate: string; dayRating: number }[];
  /** The check-in date where she last answered 6a (not what she answered). */
  lastSafetyQuestionOn: string | null;
}

export interface CheckinToday {
  form: CheckinForm;
  saved: CheckinAnswers | null;
  /** The zone her days are counted in (plan Q6). */
  dayTimeZone: string;
  offlineSafety: OfflineSafety;
}

export interface CheckinSaveBody {
  clientId: string;
  timeZone: string;
  fromReminder?: boolean;
  answers: CheckinAnswers;
}

/** Screen 20. Safety first (CLAUDE.md rule 5): safety, then pattern, then offer. */
export interface AfterCheckin {
  safety: { askSafetyQuestion: boolean; warnings: string[] };
  pattern: { topic: TopicName; reason: string; n: number; m: number; unit: 'nights' | 'days' } | null;
  offer: boolean;
}

export interface CheckinSaved {
  stored: true;
  localDate: string;
  dayNumber: number;
  edited: boolean;
  after: AfterCheckin;
}

export interface Api {
  entry(body: { age?: number; safetyItems?: string[] }): Promise<EntryResponse>;
  checks(body: { chosenTopic: TopicId; answers: SnapshotDraft['answers'] }): Promise<ChecksResponse>;
  score(body: ScoreBody): Promise<ScoreResponse>;
  /** Screen 2: age check plus a signed consent ticket; nothing stored on the server. */
  consentTicket(body: { age: number; healthTextVersion: string }): Promise<ConsentTicketResponse>;
  emailLink(body: { email: string }): Promise<void>;
  verifyLink(body: { token: string; registration?: Registration }): Promise<VerifyResponse>;
  saveSnapshot(accessToken: string, body: SnapshotSaveBody): Promise<{ stored: true; alreadySaved: boolean }>;
  refresh(): Promise<SessionResponse>;
  signOut(): Promise<void>;
  signOutAll(accessToken: string): Promise<void>;
  /** VAPID public key; null when the server has push turned off. */
  pushKey(): Promise<{ publicKey: string | null }>;
  getReminder(accessToken: string): Promise<ReminderSettings>;
  putReminder(accessToken: string, body: ReminderUpdate): Promise<ReminderSettings>;
  pushSubscribe(accessToken: string, body: PushSubscriptionBody): Promise<void>;
  pushUnsubscribe(accessToken: string, body: { endpoint: string }): Promise<void>;
  checkinToday(accessToken: string, timeZone: string): Promise<CheckinToday>;
  saveCheckin(accessToken: string, localDate: string, body: CheckinSaveBody): Promise<CheckinSaved>;
  /** She answered 6a in the check-in. The answer itself is never sent (Ivana, 28 Dec 2026). */
  safetyQuestion(accessToken: string, localDate: string, event: { crisisShown: boolean }): Promise<void>;
  warnings(accessToken: string): Promise<{ warnings: string[] }>;
  closeWarning(accessToken: string, warning: string): Promise<void>;
  unusual(accessToken: string, body: { report: UnusualReport; timeZone: string; fromCheckin: boolean }): Promise<void>;
}

export function httpApi(fetchImpl?: typeof fetch): Api {
  return {
    entry: (body) => post('/v1/snapshot/entry', body, fetchImpl),
    checks: (body) => post('/v1/snapshot/checks', body, fetchImpl),
    score: (body) => post('/v1/snapshot/score', body, fetchImpl),
    consentTicket: (body) => post('/v1/consent/ticket', body, fetchImpl),
    emailLink: (body) => post('/v1/auth/email-link', body, fetchImpl),
    verifyLink: (body) => post('/v1/auth/email-link/verify', body, fetchImpl, { withCookie: true }),
    saveSnapshot: (accessToken, body) => post('/v1/snapshot', body, fetchImpl, { bearer: accessToken }),
    refresh: () => post('/v1/auth/refresh', undefined, fetchImpl, { withCookie: true }),
    signOut: () => post('/v1/auth/sign-out', undefined, fetchImpl, { withCookie: true }),
    signOutAll: (accessToken) => post('/v1/auth/sign-out-all', undefined, fetchImpl, { withCookie: true, bearer: accessToken }),
    pushKey: () => request('GET', '/v1/push/key', undefined, fetchImpl),
    getReminder: (accessToken) => request('GET', '/v1/me/reminder', undefined, fetchImpl, { bearer: accessToken }),
    putReminder: (accessToken, body) => request('PUT', '/v1/me/reminder', body, fetchImpl, { bearer: accessToken }),
    pushSubscribe: (accessToken, body) => post('/v1/push/subscription', body, fetchImpl, { bearer: accessToken }),
    pushUnsubscribe: (accessToken, body) => post('/v1/push/unsubscribe', body, fetchImpl, { bearer: accessToken }),
    checkinToday: (accessToken, timeZone) =>
      request('GET', `/v1/checkin/today?timeZone=${encodeURIComponent(timeZone)}`, undefined, fetchImpl, { bearer: accessToken }),
    saveCheckin: (accessToken, localDate, body) => request('PUT', `/v1/checkin/${localDate}`, body, fetchImpl, { bearer: accessToken }),
    safetyQuestion: (accessToken, localDate, event) =>
      post(`/v1/checkin/${localDate}/safety-question`, event, fetchImpl, { bearer: accessToken }),
    warnings: (accessToken) => request('GET', '/v1/warnings', undefined, fetchImpl, { bearer: accessToken }),
    closeWarning: (accessToken, warning) => post(`/v1/warnings/${encodeURIComponent(warning)}/close`, undefined, fetchImpl, { bearer: accessToken }),
    unusual: (accessToken, body) => post('/v1/unusual', body, fetchImpl, { bearer: accessToken }),
  };
}
