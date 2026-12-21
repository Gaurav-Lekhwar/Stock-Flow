import { z } from 'zod';
import { id, sku } from '../../validation.js';

export const reference = z.string().trim().min(1).max(128).refine(value => !value.includes('\0'));
const item = z.strictObject({ sku, quantity: z.int().min(1).max(10000) });

export const orderSchema = z.strictObject({
  externalOrderId: reference,
  customerRef: reference,
  warehouseId: z.union([id, z.int().positive().transform(String)]),
  items: z.array(item).min(1).max(50).refine(items => {
    const skus = items.map(line => line.sku);
    return new Set(skus).size === items.length;
  })
});

export const emptyObject = z.strictObject({});
