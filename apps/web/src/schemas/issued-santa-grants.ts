import { SANTA_MAX_OFFERS } from '@baci/shared/lib/santa-wish-offer';
import { z } from 'zod';

export const issuedSantaGrantsSchema = z
  .array(
    z.object({
      productId: z.uuid(),
      santaOfferId: z.uuid(),
      expiresAt: z.iso.datetime({ offset: true }),
    })
  )
  .max(SANTA_MAX_OFFERS);
