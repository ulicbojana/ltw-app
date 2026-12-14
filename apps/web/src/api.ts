/**
 * Calls to the API. Every Snapshot call is compute-only on the server (nothing stored).
 * Requests go to the same origin (/v1/...); in development Vite proxies them.
 */
import type { ScoreResponse, SnapshotDraft, TopicId } from './types.js';

export class ApiError extends Error {
  constructor(
    readonly kind: 'offline' | 'server',
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TIMEOUT_MS = 15_000;

async function post<T>(path: string, body: unknown, fetchImpl: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('offline', 'network');
  }
  if (!res.ok) throw new ApiError('server', `status ${res.status}`);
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

export interface Api {
  entry(body: { age?: number; safetyItems?: string[] }): Promise<EntryResponse>;
  checks(body: { chosenTopic: TopicId; answers: SnapshotDraft['answers'] }): Promise<ChecksResponse>;
  score(body: { chosenTopic: TopicId; answers: SnapshotDraft['answers']; roles: string[] }): Promise<ScoreResponse>;
}

export function httpApi(fetchImpl?: typeof fetch): Api {
  return {
    entry: (body) => post('/v1/snapshot/entry', body, fetchImpl),
    checks: (body) => post('/v1/snapshot/checks', body, fetchImpl),
    score: (body) => post('/v1/snapshot/score', body, fetchImpl),
  };
}
