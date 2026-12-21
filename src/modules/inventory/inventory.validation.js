import { z } from 'zod';
import { id, sku, pagination } from '../../validation.js';

export const balanceSchema = z.strictObject({ warehouseId: id, sku });

export const lowStockSchema = z.strictObject({
  warehouseId: id,
  threshold: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(0).max(2147483647)),
  ...pagination
});

export const movementsSchema = z.strictObject({ warehouseId: id, sku, ...pagination });

export const restockSchema = z.strictObject({
  warehouseId: z.union([id, z.int().positive().transform(String)]),
  sku,
  receiptRef: z.string().trim().min(1).max(128).refine(value => !value.includes('\0')),
  quantity: z.int().min(1).max(10000)
});
