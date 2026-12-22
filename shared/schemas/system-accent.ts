import { z } from 'zod';

/** The accent of the operating system as `#rrggbb`, undefined where the system has none (anything else is none too) */
export const systemAccentSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/)
  .optional()
  .catch(undefined);

export type SystemAccent = z.infer<typeof systemAccentSchema>;
