import { z } from 'zod';
import { koraMoney } from './kora-money';

const identity = z.object({
  reference: z.string(),
  amount: koraMoney,
  currency: z.literal('NGN'),
});
export const directKoraCharge = identity.extend({
  amount_paid: koraMoney.optional(),
  amount_accepted: koraMoney.optional(),
  fee: koraMoney,
  status: z.literal('success'),
});
export const directKoraTerminal = identity.extend({
  status: z.enum(['failed', 'cancelled', 'abandoned']),
});
export const directKoraEnvelope = z.object({
  status: z.literal(true),
  data: z.unknown(),
});
export const directKoraInitialization = (reference: string) =>
  z.object({ reference: z.literal(reference), checkout_url: z.url() });
