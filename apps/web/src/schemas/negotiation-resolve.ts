import { z } from 'zod';
import { negotiationCounterAmount } from './negotiation-counter-amount';

export const negotiationResolveSchema = z
  .object({
    negotiationId: z.uuid(),
    status: z.enum(['accepted', 'rejected', 'countered']),
    counterOffer: negotiationCounterAmount.optional(),
  })
  .refine((body) => body.status !== 'countered' || body.counterOffer != null, {
    message: 'A positive counter offer is required',
    path: ['counterOffer'],
  })
  .refine((body) => body.status === 'countered' || body.counterOffer == null, {
    message: 'A counter offer amount is only allowed for countered requests',
    path: ['counterOffer'],
  });
