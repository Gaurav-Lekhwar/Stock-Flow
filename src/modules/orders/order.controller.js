import { id } from '../../validation.js';
import { orderSchema, reference, emptyObject } from './order.validation.js';
import * as service from './order.service.js';

export async function placeOrder(req, res) {
  emptyObject.parse(req.query);
  const key = reference.parse(req.get('Idempotency-Key'));
  const data = orderSchema.parse(req.body);
  const { order, created } = await service.placeOrder(req.app.locals.pool, data, key);
  res.status(created ? 201 : 200).json(order);
}

export async function getOrder(req, res) {
  emptyObject.parse(req.query);
  const orderId = id.parse(req.params.id);
  res.json(await service.getOrder(req.app.locals.pool, orderId));
}

export async function cancelOrder(req, res) {
  emptyObject.parse(req.query);
  emptyObject.parse(req.body);
  const orderId = id.parse(req.params.id);
  res.json(await service.cancelOrder(req.app.locals.pool, orderId));
}
