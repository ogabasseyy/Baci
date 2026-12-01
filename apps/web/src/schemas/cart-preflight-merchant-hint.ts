import { z } from 'zod';
import { isDomainIdentifier, isSlugShapedIdentifier } from '@/lib/validation';

const PREFLIGHT_UUID_HINT_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const cartPreflightMerchantHintSchema = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .transform((value) => value.toLowerCase())
  .refine(
    (value) =>
      PREFLIGHT_UUID_HINT_REGEX.test(value) ||
      isDomainIdentifier(value) ||
      (isSlugShapedIdentifier(value) && value.length <= 63),
    'Invalid preflight merchant hint'
  );
