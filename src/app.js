import { randomUUID } from 'node:crypto';
import express from 'express';
import { authenticate, allowRoles } from './middleware/auth.js';

export function createApp(pool, tokens = new Map()) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    next();
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  const api = express.Router();
  app.use('/api/v1', authenticate(tokens), api);

  api.get('/products', allowRoles('checkout', 'operations'));
  api.post('/products', allowRoles('operations'));
  api.get('/inventory', allowRoles('checkout', 'operations'));
  api.get('/inventory/low-stock', allowRoles('operations'));
  api.get('/inventory/movements', allowRoles('operations'));
  api.post('/inventory/restock', allowRoles('operations'));
  api.use('/orders', allowRoles('checkout'));
  api.use('/reports', allowRoles('reporting'));
  api.use('/forecasts', allowRoles('reporting'));

  return app;
}
