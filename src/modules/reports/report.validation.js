import { z } from 'zod';
import { id } from '../../validation.js';

const date = z.iso.date().refine(value => !value.startsWith('0000'));
const filters = { from: date, to: date, warehouseId: id.optional() };

function validRange({ from, to }) {
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  return days >= 1 && days <= 90;
}

export const salesSchema = z.strictObject(filters).refine(validRange);

export const topProductsSchema = z.strictObject({
  ...filters,
  limit: z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.int().max(50)).default(10)
}).refine(validRange);
