import { z } from 'zod';
import {
  BRILSTASH_FULL_FEED_QUERY,
  BRILSTASH_PILOT_LISTING_LIMIT,
} from '../config/brilstash-feed';
import { brilstashProductSchema } from './brilstash-feed';

function pageSchema(expanded: boolean) {
  return z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('ok'),
      products: z
        .array(brilstashProductSchema)
        .max(
          expanded
            ? BRILSTASH_FULL_FEED_QUERY.limit
            : BRILSTASH_PILOT_LISTING_LIMIT
        ),
      totalCount: expanded
        ? z.int().gt(BRILSTASH_PILOT_LISTING_LIMIT)
        : z.int().min(0).max(BRILSTASH_PILOT_LISTING_LIMIT),
      totalPages: expanded
        ? z.int().positive()
        : z.int().min(0).max(BRILSTASH_PILOT_LISTING_LIMIT),
      generationId: z.uuid(),
      credentialId: z.uuid(),
      payloadDigest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    z.strictObject({ status: z.literal('unauthorized') }),
    z.strictObject({ status: z.literal('ingress_unavailable') }),
    z.strictObject({ status: z.literal('invalid_query') }),
    z.strictObject({ status: z.literal('unavailable') }),
  ]);
}
export const brilStashPageResultSchema = pageSchema(false);
export const brilStashExpandedPageSchema = pageSchema(true);
