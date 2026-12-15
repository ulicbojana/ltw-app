/**
 * Web Push on this phone (brief 6.3, 10.1).
 *
 * - Permission is asked only after she has picked Morning or Evening, and only when she taps
 *   the button (never on first load).
 * - On iPhone, push exists only when the app is added to the home screen (iOS 16.4+); otherwise
 *   `supported()` is false and reminders go by email.
 * - The service worker is registered only in production builds, so in `npm run dev` push is
 *   reported as unsupported. Use `npm run build -w @ltw/web` + `npm run preview -w @ltw/web` to try it.
 */
import type { PushSubscriptionBody } from './api.js';

export type PushPermission = 'default' | 'granted' | 'denied';

export interface PushClient {
  supported(): boolean;
  permission(): PushPermission;
  /** Asks permission if needed and subscribes. 'denied' when she says no (or closes the prompt). */
  subscribe(publicKey: string): Promise<PushSubscriptionBody | 'denied'>;
  /** This browser's current subscription, if any. */
  current(): Promise<PushSubscriptionBody | null>;
  /** Ends this browser's subscription; returns its endpoint so the server can forget it. */
  unsubscribe(): Promise<string | null>;
}

function keyBytes(base64url: string): Uint8Array {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

const toBody = (s: PushSubscription) => s.toJSON() as PushSubscriptionBody;

export function browserPush(): PushClient {
  const registration = async () => (await navigator.serviceWorker.getRegistration()) ?? null;
  return {
    supported: () =>
      import.meta.env.PROD && 'serviceWorker' in navigator && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined',
    permission: () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission),
    async subscribe(publicKey) {
      const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
      if (permission !== 'granted') return 'denied';
      const reg = await navigator.serviceWorker.ready;
      const key = keyBytes(publicKey);
      const existing = await reg.pushManager.getSubscription();
      if (existing && sameKey(existing.options.applicationServerKey, key)) return toBody(existing);
      // A subscription made with another server key can't be reused.
      if (existing) await existing.unsubscribe();
      return toBody(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource }));
    },
    async current() {
      const sub = await (await registration())?.pushManager.getSubscription();
      return sub ? toBody(sub) : null;
    },
    async unsubscribe() {
      const sub = await (await registration())?.pushManager.getSubscription();
      if (!sub) return null;
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      return endpoint;
    },
  };
}
