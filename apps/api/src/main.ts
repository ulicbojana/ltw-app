import { buildServer } from './http/server.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const rateLimitPerMinute = process.env.RATE_LIMIT_PER_MINUTE ? Number(process.env.RATE_LIMIT_PER_MINUTE) : undefined;

const app = await buildServer({
  trustProxy: process.env.TRUST_PROXY === 'true',
  ...(rateLimitPerMinute !== undefined ? { rateLimitPerMinute } : {}),
});
await app.listen({ port, host });
