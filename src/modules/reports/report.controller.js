import { salesSchema, topProductsSchema } from './report.validation.js';
import * as reports from './report.service.js';

export async function getSales(req, res) {
  const filters = salesSchema.parse(req.query);
  const { pool, redis } = req.app.locals;
  res.json(await reports.getSales(pool, redis, filters));
}

export async function getTopProducts(req, res) {
  const filters = topProductsSchema.parse(req.query);
  res.json(await reports.getTopProducts(req.app.locals.pool, filters));
}
