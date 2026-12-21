import { randomUUID } from 'node:crypto';
import express from 'express';
import { authenticate, allowRoles } from './middleware/auth.js';
import { getProducts, postProduct, productError } from './modules/products/product.controller.js';

export function createApp(pool, tokens = new Map(), logger) {
  const app = express();
  app.locals.pool = pool;
  app.locals.logger = logger;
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

  api.get('/products', allowRoles('checkout', 'operations'), getProducts);
  api.post('/products', allowRoles('operations'), express.json({ limit: '64kb' }), postProduct);
  api.use('/products', productError);
  api.get('/inventory', allowRoles('checkout', 'operations'));
  api.get('/inventory/low-stock', allowRoles('operations'));
  api.get('/inventory/movements', allowRoles('operations'));
  api.post('/inventory/restock', allowRoles('operations'));
  api.use('/orders', allowRoles('checkout'));
  api.use('/reports', allowRoles('reporting'));
  api.use('/forecasts', allowRoles('reporting'));

  return app;
}
