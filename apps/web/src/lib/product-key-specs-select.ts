import { PRODUCT_KEY_SPEC_COLUMNS } from './product-key-spec-columns';

/**
 * Supabase/PostgREST projection for the product_key_specs relation.
 * Reuse this fragment in product queries so callers fetch the relation, not a
 * non-existent products.product_key_specs column. Keep fields aligned with the
 * product_key_specs table schema and with storefront consumers.
 */
export const PRODUCT_KEY_SPECS_RELATION_SELECT = `
  product_key_specs (${PRODUCT_KEY_SPEC_COLUMNS})
` as const;
