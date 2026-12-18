import { z } from 'zod';
import { sanitizeText } from '@/lib/sanitize-core';

export const billingCompanyNameSchema = z
  .string()
  .trim()
  .max(200, 'Company name must be 200 characters or less')
  .nullable()
  .optional()
  .transform((val) => {
    if (!val) return null;
    const cleaned = sanitizeText(val, 200).trim();
    return cleaned.length > 0 ? cleaned : null;
  });
