import { z } from 'zod';
import {
  PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN,
  PAY_ON_DELIVERY_SUBDIVISION_CODE_PATTERN,
} from './location-catalog';

export {
  getPayOnDeliverySubdivisionLabel,
  getPayOnDeliverySubdivisions,
  normalizePayOnDeliveryCountryCode,
  PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN,
  PAY_ON_DELIVERY_SUBDIVISION_CODE_PATTERN,
  type PayOnDeliverySubdivision,
  resolvePayOnDeliverySubdivisionCode,
} from './location-catalog';

export const payOnDeliveryLocationModes = ['all', 'selected'] as const;
export type PayOnDeliveryLocationMode =
  (typeof payOnDeliveryLocationModes)[number];

export const payOnDeliveryLocationTypes = [
  'shipping_zone',
  'country',
  'subdivision',
] as const;
export type PayOnDeliveryLocationType =
  (typeof payOnDeliveryLocationTypes)[number];

export const PAY_ON_DELIVERY_MAX_LOCATIONS = 200;

const normalizedUuidSchema = z.uuid().transform((value) => value.toLowerCase());
const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN);
const subdivisionCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PAY_ON_DELIVERY_SUBDIVISION_CODE_PATTERN);

export const payOnDeliveryLocationInputSchema = z
  .strictObject({
    locationType: z.enum(payOnDeliveryLocationTypes),
    shippingZoneId: normalizedUuidSchema.nullable().default(null),
    countryCode: countryCodeSchema.nullable().default(null),
    subdivisionCode: subdivisionCodeSchema.nullable().default(null),
  })
  .superRefine((loc, ctx) => {
    if (loc.locationType === 'shipping_zone') {
      if (!loc.shippingZoneId || loc.countryCode || loc.subdivisionCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['shippingZoneId'],
          message:
            'Shipping zone locations require shippingZoneId and no country or subdivision code.',
        });
      }
    } else if (loc.locationType === 'country') {
      if (loc.shippingZoneId || !loc.countryCode || loc.subdivisionCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['countryCode'],
          message:
            'Country locations require countryCode and no shippingZoneId or subdivisionCode.',
        });
      }
    } else if (loc.locationType === 'subdivision') {
      if (
        loc.shippingZoneId ||
        !loc.countryCode ||
        !loc.subdivisionCode ||
        !loc.subdivisionCode.startsWith(`${loc.countryCode}-`)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['subdivisionCode'],
          message:
            'Subdivision locations require matching countryCode and subdivisionCode.',
        });
      }
    }
  });

export type PayOnDeliveryLocationInput = z.infer<
  typeof payOnDeliveryLocationInputSchema
>;

export const payOnDeliveryLocationSchema = z.strictObject({
  id: normalizedUuidSchema,
  locationType: z.enum(payOnDeliveryLocationTypes),
  shippingZoneId: normalizedUuidSchema.nullable(),
  countryCode: countryCodeSchema.nullable(),
  subdivisionCode: subdivisionCodeSchema.nullable(),
  label: z.string(),
  isActive: z.boolean(),
});

export type PayOnDeliveryLocation = z.infer<typeof payOnDeliveryLocationSchema>;

export const payOnDeliveryShippingZoneOptionSchema = z.strictObject({
  id: normalizedUuidSchema,
  name: z.string(),
  isRestOfWorld: z.boolean(),
  active: z.boolean(),
  locationCount: z.number().int().nonnegative(),
});

export type PayOnDeliveryShippingZoneOption = z.infer<
  typeof payOnDeliveryShippingZoneOptionSchema
>;

export const payOnDeliveryDestinationInputSchema = z.strictObject({
  deliveryMethod: z.string().trim().min(1).max(40).nullable().optional(),
  country: z.string().trim().min(1).max(100).nullable().optional(),
  state: z.string().trim().min(1).max(100).nullable().optional(),
  countryCode: countryCodeSchema.nullable().optional(),
  subdivisionCode: subdivisionCodeSchema.nullable().optional(),
});

export type PayOnDeliveryDestinationInput = z.infer<
  typeof payOnDeliveryDestinationInputSchema
>;

export function extractPayOnDeliveryLocationSelection(
  locations: readonly PayOnDeliveryLocation[]
): { countriesKey: string; zoneIdsKey: string; subdivisionsKey: string } {
  return {
    countriesKey: locations
      .filter((loc) => loc.locationType === 'country' && loc.countryCode)
      .map((loc) => loc.countryCode as string)
      .join(','),
    zoneIdsKey: locations
      .filter(
        (loc) => loc.locationType === 'shipping_zone' && loc.shippingZoneId
      )
      .map((loc) => loc.shippingZoneId as string)
      .join(','),
    subdivisionsKey: locations
      .filter(
        (loc) => loc.locationType === 'subdivision' && loc.subdivisionCode
      )
      .map((loc) => loc.subdivisionCode as string)
      .join(','),
  };
}

export function buildPayOnDeliveryLocationInputs(
  selectedCountryCodes: readonly string[],
  selectedZoneIds: readonly string[],
  selectedSubdivisions: readonly string[]
): PayOnDeliveryLocationInput[] {
  const countryInputs: PayOnDeliveryLocationInput[] = selectedCountryCodes.map(
    (countryCode) => ({
      locationType: 'country',
      shippingZoneId: null,
      countryCode,
      subdivisionCode: null,
    })
  );
  const zoneInputs: PayOnDeliveryLocationInput[] = selectedZoneIds.map(
    (shippingZoneId) => ({
      locationType: 'shipping_zone',
      shippingZoneId,
      countryCode: null,
      subdivisionCode: null,
    })
  );
  const subdivisionInputs: PayOnDeliveryLocationInput[] =
    selectedSubdivisions.map((subdivisionCode) => ({
      locationType: 'subdivision',
      shippingZoneId: null,
      countryCode: subdivisionCode.slice(0, 2),
      subdivisionCode,
    }));
  return [...countryInputs, ...zoneInputs, ...subdivisionInputs];
}
