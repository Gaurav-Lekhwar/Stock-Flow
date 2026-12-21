import { z } from 'zod';

export const sku = z.string().regex(/^[A-Z0-9_-]{1,64}$/);
export const id = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807');

export const pagination = {
  afterId: id.or(z.literal('0')).default('0'),
  limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number)
    .pipe(z.int().max(100)).default(25)
};
