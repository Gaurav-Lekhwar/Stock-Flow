import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadTokens } from '../src/config/tokens.js';

const env = {
  CHECKOUT_TOKEN: 'a'.repeat(64),
  OPS_TOKEN: 'b'.repeat(64),
  REPORT_TOKEN: 'c'.repeat(64)
};

const app = createApp(null, loadTokens(env));

// Stand-ins for future controllers, registered only in tests.
app.all('/api/v1/*path', (req, res) => res.json({ role: req.role }));

it('protects even new API routes and returns the request ID', async () => {
  const response = await request(app).get('/api/v1/new-route').expect(401);
  expect(response.headers['www-authenticate']).toBe('Bearer');
  expect(response.body.error.code).toBe('UNAUTHORIZED');
  expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
});

it.each(['Basic credentials', 'Bearer wrong', 'Bearer', 'Bearer token extra'])(
  'rejects invalid authorization: %s', async header => {
    await request(app).get('/api/v1/products').set('Authorization', header).expect(401);
  }
);

const roles = {
  checkout: env.CHECKOUT_TOKEN,
  operations: env.OPS_TOKEN,
  reporting: env.REPORT_TOKEN
};

it.each([
  ['get', '/products', ['checkout', 'operations']],
  ['post', '/products', ['operations']],
  ['get', '/inventory', ['checkout', 'operations']],
  ['get', '/inventory/low-stock', ['operations']],
  ['get', '/inventory/movements', ['operations']],
  ['post', '/inventory/restock', ['operations']],
  ['post', '/orders', ['checkout']],
  ['get', '/orders/1', ['checkout']],
  ['post', '/orders/1/cancel', ['checkout']],
  ['get', '/reports/sales', ['reporting']],
  ['get', '/reports/top-products', ['reporting']],
  ['get', '/forecasts/restock', ['reporting']]
])('checks all three roles for %s %s', async (method, path, allowed) => {
  for (const [role, token] of Object.entries(roles)) {
    const response = await request(app)[method]('/api/v1' + path)
      .set('Authorization', 'Bearer ' + token);

    if (allowed.includes(role)) {
      expect(response.status).toBe(200);
      expect(response.body.role).toBe(role);
    } else {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    }
  }
});

it('ignores roles supplied by the caller', async () => {
  await request(app).post('/api/v1/products?role=operations')
    .set('Authorization', 'Bearer ' + env.CHECKOUT_TOKEN)
    .send({ role: 'operations' })
    .expect(403);
});

it('accepts a previous token only while configured', async () => {
  const oldToken = 'd'.repeat(64);
  const tokens = loadTokens({ ...env, OPS_TOKEN_PREVIOUS: oldToken });
  const rotatingApp = createApp(null, tokens);
  rotatingApp.post('/api/v1/products', (req, res) => res.sendStatus(204));

  for (const token of [oldToken, env.OPS_TOKEN]) {
    await request(rotatingApp).post('/api/v1/products')
      .set('Authorization', 'Bearer ' + token).expect(204);
  }
  await request(app).post('/api/v1/products')
    .set('Authorization', 'Bearer ' + oldToken).expect(401);
});

it('rejects missing, short or reused credentials', () => {
  expect(() => loadTokens({})).toThrow();
  expect(() => loadTokens({ ...env, OPS_TOKEN: 'short' })).toThrow();
  expect(() => loadTokens({ ...env, OPS_TOKEN: env.REPORT_TOKEN })).toThrow();
  expect(() => loadTokens({ ...env, OPS_TOKEN_PREVIOUS: env.CHECKOUT_TOKEN })).toThrow();
});
