import z from 'zod';
import { normalizeEnvBoolean } from '@/lib/env-boolean';

export const defaultFalseBooleanStringSchema = z.preprocess((value) => {
  if (value === undefined) return false;
  if (typeof value !== 'string') return value;

  const trimmed = value.trim();
  if (!trimmed) return false;

  return normalizeEnvBoolean(trimmed) ?? value;
}, z.boolean());
