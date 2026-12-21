import { z } from 'zod';
import { id, sku } from '../../validation.js';

export const forecastSchema = z.strictObject({
  warehouseId: id,
  sku,
  safetyStock: z.string().regex(/^\d+$/).transform(Number)
    .pipe(z.int().min(0).max(10000)).default(0)
});
