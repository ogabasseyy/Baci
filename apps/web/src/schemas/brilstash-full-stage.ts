import { z } from 'zod';
import { BRILSTASH_PILOT_LISTING_LIMIT } from '../config/brilstash-feed';
import { OGABASSEY_MERCHANT_ID } from '../config/ogabassey';
import { brilstashProductSchema } from './brilstash-feed';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const scope = {
  merchantId: z.literal(OGABASSEY_MERCHANT_ID),
  installationId: z.uuid(),
  sourceTime: z.iso.datetime({ offset: true }),
  pilotDigest: digest,
};
export const fullStageSchema = z.strictObject({
  ...scope,
  products: z.array(brilstashProductSchema).min(BRILSTASH_PILOT_LISTING_LIMIT),
  identities: z.record(z.string(), digest),
  belowFloor: z.int().nonnegative(),
  rejected: z.array(
    z.strictObject({ sourceRef: z.string(), code: z.string() })
  ),
  digest,
});
export type FullStage = z.infer<typeof fullStageSchema>;
