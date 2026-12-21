import * as service from './inventory.service.js';
import { balanceSchema, lowStockSchema, movementsSchema, restockSchema } from './inventory.validation.js';
import { ApiError } from '../../middleware/errors.js';

export async function getBalance(req, res) {
  const filters = balanceSchema.parse(req.query);
  res.json(await service.getBalance(req.app.locals.pool, filters));
}

export async function getLowStock(req, res) {
  const filters = lowStockSchema.parse(req.query);
  res.json(await service.getLowStock(req.app.locals.pool, filters));
}

export async function getMovements(req, res) {
  const filters = movementsSchema.parse(req.query);
  res.json(await service.getMovements(req.app.locals.pool, filters));
}

export async function restock(req, res) {
  if (Object.keys(req.query).length > 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Restock only accepts a JSON body');
  }
  const data = restockSchema.parse(req.body);
  const { created, receiptId, balanceAfter } = await service.restock(req.app.locals.pool, data);
  res.status(created ? 201 : 200).json({ receiptId, balanceAfter });
}
