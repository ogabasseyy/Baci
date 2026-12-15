import { z } from 'zod';
import { cacheInvalidationClaimSchema } from './cache-invalidation-claim';

const MAX_CLAIMS_PER_BATCH = 20;
const MAX_BROAD_CLAIMS_PER_BATCH = 5;

export const cacheInvalidationDrainCronResponseSchemas = {
  claims: z
    .array(cacheInvalidationClaimSchema)
    .max(MAX_CLAIMS_PER_BATCH)
    .refine(
      (claims) =>
        claims.filter((claim) => claim.target_kind !== 'storefront_product')
          .length <= MAX_BROAD_CLAIMS_PER_BATCH,
      { message: 'Broad claims exceed the per-batch ceiling' }
    ),
  deadLetters: z.boolean(),
};
