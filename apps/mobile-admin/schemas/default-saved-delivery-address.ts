import { z } from 'zod';

export const defaultSavedDeliveryAddressSchema = z.object({
  is_default: z.boolean().optional(),
  address: z.string().trim().min(1),
  city: z.string().nullish(),
  state: z.string().nullish(),
  country: z.string().nullish(),
  country_code: z.string().nullish(),
  postal_code: z.string().nullish(),
  full_name: z.preprocess(
    (value) => (typeof value === 'string' ? value : undefined),
    z.string().optional()
  ),
  phone: z.string().nullish(),
});

export type SavedDeliveryAddress = z.infer<
  typeof defaultSavedDeliveryAddressSchema
>;
