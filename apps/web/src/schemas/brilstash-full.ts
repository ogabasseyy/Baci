import { z } from 'zod';
import { BRILSTASH_PILOT_LISTING_LIMIT } from '../config/brilstash-feed';
import { OGABASSEY_MERCHANT_ID } from '../config/ogabassey';
import { brilstashProductSchema } from './brilstash-feed';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const row = z.strictObject({
  id: z.uuid(),
  parent: z.uuid(),
  kind: z.enum(['product', 'variant', 'offer']),
  name: z.string().nullable(),
  slug: z.string().nullable(),
  brand: z.string().nullable(),
  category: z.string().nullable(),
  condition: z.string().nullable(),
  parentCondition: z.string().nullable(),
  price: z.number().nullable(),
  fallback: z
    .array(
      z
        .string()
        .regex(
          /^https:\/\/cdn\.ogabassey\.com\/core-assets\/products\/[a-zA-Z0-9_./-]+$/
        )
        .refine((s) => !s.includes('..'))
    )
    .max(10)
    .optional(),
  images: z.array(z.string()).max(10),
  inventory: z.int().nullable(),
  onDemand: z.boolean(),
  selectable: z.boolean(),
  attributes: z.record(z.string(), z.union([z.string(), z.number()])),
});
const scope = {
  merchantId: z.literal(OGABASSEY_MERCHANT_ID),
  installationId: z.uuid(),
  sourceTime: z.iso.datetime({ offset: true }),
  pilotDigest: digest,
};
export const fullSourceSchema = z
  .strictObject({
    ...scope,
    pilot: z
      .array(brilstashProductSchema)
      .length(BRILSTASH_PILOT_LISTING_LIMIT),
    count: z.int().nonnegative(),
    rows: z.array(row),
  })
  .refine((value) => value.rows.length === value.count);
export type FullRow = z.infer<typeof row>;
