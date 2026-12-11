export const OGABASSEY_ENTITY = {
  businessType: 'electronics',
  categories: ['phones', 'laptops', 'gaming', 'gadgets', 'accessories'],
  displayName: 'Ogabassey',
  topicalFocus:
    'new, open-box, and tested UK-used phones, laptops, gaming devices, accessories, device swaps, repairs, and Pay Small Small gadget payments in Nigeria',
} as const;

export function normalizeOgabasseyBusinessType(input: {
  business_type?: string | null;
  custom_domain?: string | null;
  slug?: string | null;
}): string {
  const isOgabassey =
    input.slug?.toLowerCase() === 'ogabassey' ||
    input.custom_domain?.toLowerCase() === 'ogabassey.com';

  return isOgabassey
    ? OGABASSEY_ENTITY.businessType
    : input.business_type?.trim() || 'general';
}
