import { createProduct, listProducts } from './product.service.js';
import { productSchema, filtersSchema } from './product.validation.js';

import { sendError } from '../../middleware/errors.js';

export async function postProduct(req, res) {
  const product = productSchema.safeParse(req.body);
  if (!product.success || Object.keys(req.query).length > 0) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Provide a valid sku, name, categoryId and price');
  }

  const created = await createProduct(req.app.locals.pool, product.data);
  if (!created) {
    return sendError(res, 409, 'DUPLICATE_SKU', 'This SKU already exists');
  }
  res.status(201).json(created);
}

export async function getProducts(req, res) {
  const filters = filtersSchema.safeParse(req.query);
  if (!filters.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid product filters or pagination');
  }

  const page = await listProducts(req.app.locals.pool, filters.data);
  res.json(page);
}
