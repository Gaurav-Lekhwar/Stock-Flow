import { createProduct, listProducts } from './product.service.js';
import { productSchema, filtersSchema } from './product.validation.js';

function sendError(res, status, code, message) {
  return res.status(status).json({
    error: { code, message, requestId: res.get('X-Request-Id') }
  });
}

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

export function productError(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') {
    return sendError(res, 413, 'BODY_TOO_LARGE', 'Maximum body size is 64 KB');
  }
  if (error.status === 400 || error.status === 415) {
    return sendError(res, error.status, 'INVALID_JSON', 'Expected a valid JSON body');
  }
  if (error.code === '23503') {
    return sendError(res, 404, 'CATEGORY_NOT_FOUND', 'Category not found');
  }

  req.app.locals.logger?.error({ code: error.code, requestId: res.get('X-Request-Id') }, 'Product request failed');
  const unavailable = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', '57P01', '57P03', '53300'];
  if (unavailable.includes(error.code) || error.code?.startsWith('08') || /timeout|connection terminated/i.test(error.message)) {
    return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Database unavailable');
  }
  return sendError(res, 500, 'INTERNAL_ERROR', 'Product request failed');
}
