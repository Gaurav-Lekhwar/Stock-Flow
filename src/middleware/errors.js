import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sendError(res, status, code, message) {
  return res.status(status).json({
    error: { code, message, requestId: res.get('X-Request-Id') }
  });
}

export function handleError(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ApiError) {
    return sendError(res, error.status, error.code, error.message);
  }
  if (error instanceof ZodError) {
    const field = error.issues[0].path[0] || 'request';
    return sendError(res, 400, 'VALIDATION_ERROR', `Invalid ${field}`);
  }
  if (error.code === '22003') {
    return sendError(res, 409, 'STOCK_LIMIT', 'Stock exceeds the supported quantity');
  }
  if (error.type === 'entity.too.large') {
    return sendError(res, 413, 'BODY_TOO_LARGE', 'Maximum body size is 64 KB');
  }
  if (error.status === 400 || error.status === 415) {
    return sendError(res, error.status, 'INVALID_JSON', 'Expected a valid JSON body');
  }
  if (error.code === '23503' && error.table === 'products') {
    return sendError(res, 404, 'CATEGORY_NOT_FOUND', 'Category not found');
  }

  req.app.locals.logger?.error({ code: error.code, requestId: res.get('X-Request-Id') }, 'API request failed');
  const unavailable = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', '57P01', '57P03', '53300'];
  if (unavailable.includes(error.code) || error.code?.startsWith('08') || /timeout|connection terminated/i.test(error.message)) {
    return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Database unavailable');
  }
  return sendError(res, 500, 'INTERNAL_ERROR', 'API request failed');
}
