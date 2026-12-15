/** The service worker never caches API calls (health data) and serves the shell offline. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

function loadWorker() {
  const source = readFileSync(new URL('../scripts/sw-template.js', import.meta.url), 'utf8')
    .replace('__VERSION__', 'test')
    .replace('__PRECACHE__', '["/"]');
  const handlers: Record<string, (e: unknown) => void> = {};
  const self = {
    location: { origin: 'https://app.example' },
    addEventListener: (name: string, fn: (e: unknown) => void) => (handlers[name] = fn),
  };
  const caches = { match: () => Promise.resolve('cached-shell') };
  new Function('self', 'caches', 'fetch', source)(self, caches, () => Promise.reject(new Error('offline')));
  return handlers;
}

const fetchEvent = (url: string, mode = 'cors', method = 'GET') => {
  const respondWith = vi.fn();
  return { event: { request: { url, mode, method }, respondWith }, respondWith };
};

describe('service worker', () => {
  it('leaves /v1/ API requests alone (never cached)', () => {
    const { fetch } = loadWorker();
    for (const url of ['https://app.example/v1/snapshot/score', 'https://app.example/v1/snapshot/checks']) {
      const { event, respondWith } = fetchEvent(url);
      fetch!(event);
      expect(respondWith).not.toHaveBeenCalled();
    }
  });

  it('leaves POST and other-origin requests alone', () => {
    const { fetch } = loadWorker();
    const post = fetchEvent('https://app.example/x', 'cors', 'POST');
    fetch!(post.event);
    expect(post.respondWith).not.toHaveBeenCalled();
    const other = fetchEvent('https://other.example/a.js');
    fetch!(other.event);
    expect(other.respondWith).not.toHaveBeenCalled();
  });

  it('answers navigations with the cached shell when offline', async () => {
    const { fetch } = loadWorker();
    const nav = fetchEvent('https://app.example/', 'navigate');
    fetch!(nav.event);
    expect(nav.respondWith).toHaveBeenCalledOnce();
    await expect(nav.respondWith.mock.calls[0]![0]).resolves.toBe('cached-shell');
  });
});

describe('service worker reminders (brief 6.3)', () => {
  function loadWithRegistration() {
    const source = readFileSync(new URL('../scripts/sw-template.js', import.meta.url), 'utf8')
      .replace('__VERSION__', 'test')
      .replace('__PRECACHE__', '["/"]');
    const handlers: Record<string, (e: unknown) => void> = {};
    const showNotification = vi.fn(() => Promise.resolve());
    const openWindow = vi.fn(() => Promise.resolve(null));
    const self = {
      location: { origin: 'https://app.example' },
      addEventListener: (name: string, fn: (e: unknown) => void) => (handlers[name] = fn),
      registration: { showNotification },
      clients: { matchAll: () => Promise.resolve([]), openWindow },
    };
    new Function('self', 'caches', 'fetch', source)(self, {}, () => Promise.reject(new Error('offline')));
    return { handlers, showNotification, openWindow };
  }

  it('shows the generic text the server sent, as one replaceable notification', async () => {
    const { handlers, showNotification } = loadWithRegistration();
    const waitUntil = vi.fn();
    handlers.push!({ data: { json: () => ({ title: 'How are you today?', body: '30 seconds', url: '/checkin' }) }, waitUntil });
    expect(showNotification).toHaveBeenCalledWith('How are you today?', expect.objectContaining({ body: '30 seconds', tag: 'ltw-reminder', data: { url: '/checkin' } }));
    expect(waitUntil).toHaveBeenCalledOnce();
  });

  it('ignores a push with no title or bad JSON', () => {
    const { handlers, showNotification } = loadWithRegistration();
    handlers.push!({ data: { json: () => { throw new Error('bad'); } }, waitUntil: vi.fn() });
    handlers.push!({ data: null, waitUntil: vi.fn() });
    expect(showNotification).not.toHaveBeenCalled();
  });

  it('a tap opens only pages on this site', async () => {
    const { handlers, openWindow } = loadWithRegistration();
    for (const [url, expected] of [
      ['/checkin?t=1', '/checkin?t=1'],
      ['https://evil.example/phish', '/'],
    ]) {
      const close = vi.fn();
      let done: Promise<unknown> = Promise.resolve();
      handlers.notificationclick!({ notification: { close, data: { url } }, waitUntil: (p: Promise<unknown>) => (done = p) });
      await done;
      expect(close).toHaveBeenCalled();
      expect(openWindow).toHaveBeenLastCalledWith(expected);
    }
  });
});
