import { randomUUID } from 'node:crypto';
import express from 'express';
import { setupDocs } from './docs/swagger.js';
import { authenticate, allowRoles } from './middleware/auth.js';
import { getProducts, postProduct } from './modules/products/product.controller.js';
import { handleError } from './middleware/errors.js';
import * as inventory from './modules/inventory/inventory.controller.js';
import * as orders from './modules/orders/order.controller.js';
import * as reports from './modules/reports/report.controller.js';
import { getRestockForecast } from './modules/forecasts/forecast.controller.js';

export function createApp(pool, tokens = new Map(), logger, redis = null) {
  const app = express();
  app.locals.redis = redis;
  app.locals.pool = pool;
  app.locals.logger = logger;
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    next();
  });

  setupDocs(app);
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
  api.get('/inventory', allowRoles('checkout', 'operations'), inventory.getBalance);
  api.get('/inventory/low-stock', allowRoles('operations'), inventory.getLowStock);
  api.get('/inventory/movements', allowRoles('operations'), inventory.getMovements);
  api.post('/inventory/restock', allowRoles('operations'), express.json({ limit: '64kb' }), inventory.restock);
  api.use('/orders', allowRoles('checkout'));
  api.post('/orders', express.json({ limit: '64kb' }), orders.placeOrder);
  api.get('/orders/:id', orders.getOrder);
  api.post('/orders/:id/cancel', express.json({ limit: '64kb' }), orders.cancelOrder);
  api.use('/reports', allowRoles('reporting'));
  api.get('/reports/sales', reports.getSales);
  api.get('/reports/top-products', reports.getTopProducts);
  api.use('/forecasts', allowRoles('reporting'));
  api.get('/forecasts/restock', getRestockForecast);
  api.use(handleError);

  return app;
}
