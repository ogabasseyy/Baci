import { z } from 'zod';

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

export const PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;
export const PAY_ON_DELIVERY_SUBDIVISION_CODE_PATTERN =
  /^[A-Z]{2}-[A-Z0-9]{1,3}$/;
export const PAY_ON_DELIVERY_MAX_LOCATIONS = 200;

export interface PayOnDeliverySubdivision {
  code: string;
  name: string;
  aliases?: readonly string[];
}

const NIGERIA_SUBDIVISIONS: readonly PayOnDeliverySubdivision[] = [
  { code: 'NG-AB', name: 'Abia' },
  { code: 'NG-AD', name: 'Adamawa' },
  { code: 'NG-AK', name: 'Akwa Ibom' },
  { code: 'NG-AN', name: 'Anambra' },
  { code: 'NG-BA', name: 'Bauchi' },
  { code: 'NG-BY', name: 'Bayelsa' },
  { code: 'NG-BE', name: 'Benue' },
  { code: 'NG-BO', name: 'Borno' },
  { code: 'NG-CR', name: 'Cross River' },
  { code: 'NG-DE', name: 'Delta' },
  { code: 'NG-EB', name: 'Ebonyi' },
  { code: 'NG-ED', name: 'Edo' },
  { code: 'NG-EK', name: 'Ekiti' },
  { code: 'NG-EN', name: 'Enugu' },
  {
    code: 'NG-FC',
    name: 'Abuja (FCT)',
    aliases: [
      'FCT',
      'FCT - Abuja',
      'FCT Abuja',
      'Abuja',
      'Federal Capital Territory',
      'Abuja Federal Capital Territory',
    ],
  },
  { code: 'NG-GO', name: 'Gombe' },
  { code: 'NG-IM', name: 'Imo' },
  { code: 'NG-JI', name: 'Jigawa' },
  { code: 'NG-KD', name: 'Kaduna' },
  { code: 'NG-KN', name: 'Kano' },
  { code: 'NG-KT', name: 'Katsina' },
  { code: 'NG-KE', name: 'Kebbi' },
  { code: 'NG-KO', name: 'Kogi' },
  { code: 'NG-KW', name: 'Kwara' },
  { code: 'NG-LA', name: 'Lagos' },
  { code: 'NG-NA', name: 'Nasarawa', aliases: ['Nassarawa'] },
  { code: 'NG-NI', name: 'Niger' },
  { code: 'NG-OG', name: 'Ogun' },
  { code: 'NG-ON', name: 'Ondo' },
  { code: 'NG-OS', name: 'Osun' },
  { code: 'NG-OY', name: 'Oyo' },
  { code: 'NG-PL', name: 'Plateau' },
  { code: 'NG-RI', name: 'Rivers' },
  { code: 'NG-SO', name: 'Sokoto' },
  { code: 'NG-TA', name: 'Taraba' },
  { code: 'NG-YO', name: 'Yobe' },
  { code: 'NG-ZA', name: 'Zamfara' },
];

const INDIA_SUBDIVISIONS: readonly PayOnDeliverySubdivision[] = [
  { code: 'IN-AP', name: 'Andhra Pradesh' },
  { code: 'IN-AR', name: 'Arunachal Pradesh' },
  { code: 'IN-AS', name: 'Assam' },
  { code: 'IN-BR', name: 'Bihar' },
  { code: 'IN-CT', name: 'Chhattisgarh' },
  { code: 'IN-GA', name: 'Goa' },
  { code: 'IN-GJ', name: 'Gujarat' },
  { code: 'IN-HR', name: 'Haryana' },
  { code: 'IN-HP', name: 'Himachal Pradesh' },
  { code: 'IN-JH', name: 'Jharkhand' },
  { code: 'IN-KA', name: 'Karnataka' },
  { code: 'IN-KL', name: 'Kerala' },
  { code: 'IN-MP', name: 'Madhya Pradesh' },
  { code: 'IN-MH', name: 'Maharashtra' },
  { code: 'IN-MN', name: 'Manipur' },
  { code: 'IN-ML', name: 'Meghalaya' },
  { code: 'IN-MZ', name: 'Mizoram' },
  { code: 'IN-NL', name: 'Nagaland' },
  { code: 'IN-OD', name: 'Odisha', aliases: ['Orissa'] },
  { code: 'IN-PB', name: 'Punjab' },
  { code: 'IN-RJ', name: 'Rajasthan' },
  { code: 'IN-SK', name: 'Sikkim' },
  { code: 'IN-TN', name: 'Tamil Nadu' },
  { code: 'IN-TG', name: 'Telangana' },
  { code: 'IN-TR', name: 'Tripura' },
  { code: 'IN-UP', name: 'Uttar Pradesh' },
  { code: 'IN-UT', name: 'Uttarakhand', aliases: ['Uttaranchal'] },
  { code: 'IN-WB', name: 'West Bengal' },
  {
    code: 'IN-AN',
    name: 'Andaman and Nicobar Islands',
    aliases: ['Andaman & Nicobar Islands'],
  },
  { code: 'IN-CH', name: 'Chandigarh' },
  {
    code: 'IN-DH',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    aliases: ['Dadra and Nagar Haveli', 'Daman and Diu'],
  },
  {
    code: 'IN-DL',
    name: 'Delhi',
    aliases: [
      'NCT of Delhi',
      'National Capital Territory of Delhi',
      'New Delhi',
    ],
  },
  {
    code: 'IN-JK',
    name: 'Jammu and Kashmir',
    aliases: ['Jammu & Kashmir'],
  },
  { code: 'IN-LA', name: 'Ladakh' },
  { code: 'IN-LD', name: 'Lakshadweep' },
  { code: 'IN-PY', name: 'Puducherry', aliases: ['Pondicherry'] },
];

const UAE_SUBDIVISIONS: readonly PayOnDeliverySubdivision[] = [
  { code: 'AE-AZ', name: 'Abu Dhabi', aliases: ['Abu Zaby', 'Abudhabi'] },
  { code: 'AE-AJ', name: 'Ajman' },
  { code: 'AE-DU', name: 'Dubai', aliases: ['Dubayy'] },
  { code: 'AE-FU', name: 'Fujairah', aliases: ['Al Fujairah', 'Al Fujayrah'] },
  {
    code: 'AE-RK',
    name: 'Ras Al Khaimah',
    aliases: ['Ras al-Khaimah', "Ra's al Khaymah"],
  },
  { code: 'AE-SH', name: 'Sharjah', aliases: ['Ash Shariqah'] },
  {
    code: 'AE-UQ',
    name: 'Umm Al Quwain',
    aliases: ['Umm al-Quwain', 'Umm al Qaywayn'],
  },
];

const SUBDIVISIONS_BY_COUNTRY: Record<
  string,
  readonly PayOnDeliverySubdivision[]
> = {
  NG: NIGERIA_SUBDIVISIONS,
  IN: INDIA_SUBDIVISIONS,
  AE: UAE_SUBDIVISIONS,
};

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  nigeria: 'NG',
  ng: 'NG',
  india: 'IN',
  in: 'IN',
  'united arab emirates': 'AE',
  uae: 'AE',
  ae: 'AE',
  ghana: 'GH',
  gh: 'GH',
  kenya: 'KE',
  ke: 'KE',
  'south africa': 'ZA',
  za: 'ZA',
  'united kingdom': 'GB',
  uk: 'GB',
  gb: 'GB',
  'united states': 'US',
  usa: 'US',
  us: 'US',
  canada: 'CA',
  ca: 'CA',
};

const GENERIC_SUBDIVISION_SUFFIX = /\s+(?:state|province|region)$/;

function normalizeLocationToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(GENERIC_SUBDIVISION_SUFFIX, '')
    .trim();
}

const subdivisionLookupCache = new Map<string, Map<string, string>>();

function getSubdivisionLookup(countryCode: string): Map<string, string> {
  const country = countryCode.trim().toUpperCase();
  const cached = subdivisionLookupCache.get(country);
  if (cached) return cached;

  const lookup = new Map<string, string>();
  for (const sub of SUBDIVISIONS_BY_COUNTRY[country] ?? []) {
    lookup.set(normalizeLocationToken(sub.name), sub.code);
    lookup.set(normalizeLocationToken(sub.code), sub.code);
    for (const alias of sub.aliases ?? []) {
      lookup.set(normalizeLocationToken(alias), sub.code);
    }
  }
  subdivisionLookupCache.set(country, lookup);
  return lookup;
}

export function normalizePayOnDeliveryCountryCode(
  input: string | null | undefined
): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (PAY_ON_DELIVERY_COUNTRY_CODE_PATTERN.test(upper)) {
    return upper === 'UK' ? 'GB' : upper;
  }
  const normalized = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return COUNTRY_NAME_TO_CODE[normalized] ?? null;
}

export function getPayOnDeliverySubdivisions(
  countryCode: string | null | undefined
): readonly PayOnDeliverySubdivision[] {
  const normalized = normalizePayOnDeliveryCountryCode(countryCode);
  if (!normalized) return [];
  return SUBDIVISIONS_BY_COUNTRY[normalized] ?? [];
}

export function resolvePayOnDeliverySubdivisionCode(
  countryCode: string | null | undefined,
  stateNameOrCode: string | null | undefined
): string | null {
  const normalizedCountry = normalizePayOnDeliveryCountryCode(countryCode);
  if (!normalizedCountry || !stateNameOrCode) return null;
  const normalized = normalizeLocationToken(stateNameOrCode);
  if (!normalized) return null;
  const matched = getSubdivisionLookup(normalizedCountry).get(normalized);
  if (matched) return matched;

  const upper = stateNameOrCode.trim().toUpperCase();
  if (
    PAY_ON_DELIVERY_SUBDIVISION_CODE_PATTERN.test(upper) &&
    upper.startsWith(`${normalizedCountry}-`)
  ) {
    return upper;
  }
  return null;
}

export function getPayOnDeliverySubdivisionLabel(
  subdivisionCode: string | null | undefined
): string | null {
  if (!subdivisionCode) return null;
  const upper = subdivisionCode.trim().toUpperCase();
  const countryCode = upper.slice(0, 2);
  const found = (SUBDIVISIONS_BY_COUNTRY[countryCode] ?? []).find(
    (entry) => entry.code === upper
  );
  return found?.name ?? upper;
}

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
