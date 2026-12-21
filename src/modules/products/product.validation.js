import { z } from 'zod';

const sku = z.string().regex(/^[A-Z0-9_-]{1,64}$/);
const name = z.string().trim().min(1).refine(value => !value.includes('\0'));
const id = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807');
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
  afterId: id.or(z.literal('0')).default('0'),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number)
    .pipe(z.int().max(100)).default(25)
}).refine(filters => {
  if (!filters.minPrice || !filters.maxPrice) return true;
  return Number(filters.minPrice) <= Number(filters.maxPrice);
}, 'minPrice cannot exceed maxPrice');
