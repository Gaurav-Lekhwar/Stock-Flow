import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';

it('reports liveness without querying PostgreSQL', async () => {
  const pool = { query: vi.fn() };
  const app = createApp(pool);
  const first = await request(app).get('/health').expect(200, { status: 'ok' });
  const second = await request(app).get('/health').expect(200);
  expect(first.headers['x-request-id']).toBeTruthy();
  expect(second.headers['x-request-id']).not.toBe(first.headers['x-request-id']);
  expect(pool.query).not.toHaveBeenCalled();
});

it('reports readiness after a successful query', async () => {
  const pool = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  await request(createApp(pool)).get('/ready').expect(200, { status: 'ready' });
  expect(pool.query).toHaveBeenCalledWith('SELECT 1');
});

it('returns 503 without exposing database errors', async () => {
  const pool = { query: vi.fn().mockRejectedValue(new Error('private details')) };
  await request(createApp(pool)).get('/ready').expect(503, { status: 'unavailable' });
});
