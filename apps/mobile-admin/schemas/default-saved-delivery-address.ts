import { z } from 'zod';

const optionalString = z.preprocess(
  (value) => (typeof value === 'string' ? value : undefined),
  z.string().optional()
);

export const defaultSavedDeliveryAddressSchema = z.object({
  is_default: z.boolean().optional(),
  address: z.string().trim().min(1),
  city: z.string().nullish(),
  state: z.string().nullish(),
  country: z.string().nullish(),
  country_code: z.string().nullish(),
  postal_code: z.string().nullish(),
  full_name: optionalString,
  phone: optionalString,
});

export type SavedDeliveryAddress = z.infer<
  typeof defaultSavedDeliveryAddressSchema
>;
