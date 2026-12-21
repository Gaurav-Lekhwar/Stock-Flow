import { z } from 'zod';

const schema = z.object({
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).or(z.literal('')).optional(),
  HOST: z.enum(['127.0.0.1', '0.0.0.0']).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
});

export const env = schema.parse(process.env);
