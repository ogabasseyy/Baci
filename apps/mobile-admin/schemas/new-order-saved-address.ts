import { z } from 'zod';

export const newOrderDefaultSavedAddressSchema = z.object({
  is_default: z.literal(true),
  address: z.string().trim().min(1),
  city: z.string().nullish(),
  state: z.string().nullish(),
  country: z.string().nullish(),
  country_code: z.string().nullish(),
  postal_code: z.string().nullish(),
});
