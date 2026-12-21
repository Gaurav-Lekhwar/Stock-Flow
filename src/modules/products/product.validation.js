import { z } from 'zod';

import { id, sku, pagination } from '../../validation.js';
const name = z.string().trim().min(1).refine(value => !value.includes('\0'));
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);

export const productSchema = z.strictObject({
  sku,
  name,
  categoryId: z.union([id, z.int().positive().transform(String)]),
  price: z.union([z.string(), z.number().transform(String)])
    .pipe(money).refine(value => Number(value) > 0)
});

export const filtersSchema = z.strictObject({
  sku: sku.optional(),
  name: name.optional(),
  categoryId: id.optional(),
  minPrice: money.optional(),
  maxPrice: money.optional(),
  ...pagination
}).refine(filters => {
  if (!filters.minPrice || !filters.maxPrice) return true;
  return Number(filters.minPrice) <= Number(filters.maxPrice);
}, 'minPrice cannot exceed maxPrice');
