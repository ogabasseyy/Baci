import { z } from 'zod';
import { buildProductSearchQuery } from './product-search';

export const MAX_SEARCH_ASSISTANCE_QUERY_LENGTH = 120;

// Single source for the assistance query rule (trimmed 2–120 chars plus a
// catalog term): the request schema, the proposal schema, and both
// storefront gates validate against this field so the advertised action
// can never promise a request the API would reject.
export const searchAssistanceQuerySchema = z
  .string()
  .trim()
  .min(2)
  .max(MAX_SEARCH_ASSISTANCE_QUERY_LENGTH)
  .refine((value) => Boolean(buildProductSearchQuery(value).normalized));
