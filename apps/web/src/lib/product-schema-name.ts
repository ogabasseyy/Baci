import type { ProductVariant } from './products';

const PRIORITY_ATTRIBUTE_KEYS = ['color', 'colour', 'size', 'storage', 'ram'];
const NON_OPTION_ATTRIBUTE_KEYS = new Set([
  'asin',
  'barcode',
  'color_hex',
  'condition_notes',
  'description',
  'dimensions',
  'ean',
  'gtin',
  'gtin8',
  'gtin12',
  'gtin13',
  'gtin14',
  'id',
  'image',
  'images',
  'isbn',
  'mpn',
  'notes',
  'part_number',
  'pn',
  'primary_image',
  'sku',
  'spec',
  'specification',
  'specifications',
  'specs',
  'swatch',
  'upc',
  'url',
  'weight',
  'weight_g',
  'weight_kg',
]);
const CSS_HEX_COLOR_PATTERN = /^#[0-9a-f]{3,8}$/i;
const URL_VALUE_PATTERN = /^https?:\/\//i;
const MAX_NON_PRIORITY_OPTION_LENGTH = 60;

export function buildVariantSchemaName(
  productName: string,
  attributes: ProductVariant['attributes']
): string {
  // Keep the product title and concise distinguishing option values.
  // Exclude internal identifiers, gallery URLs, and verbose spec dumps.
  const entries = Object.entries(attributes ?? {}).filter(
    ([key]) => !NON_OPTION_ATTRIBUTE_KEYS.has(key.trim().toLowerCase())
  );
  const orderedEntries = [
    ...entries.filter(([key]) =>
      PRIORITY_ATTRIBUTE_KEYS.includes(key.toLowerCase())
    ),
    ...entries.filter(
      ([key]) => !PRIORITY_ATTRIBUTE_KEYS.includes(key.toLowerCase())
    ),
  ];

  const orderedValues: string[] = [];
  const seenValues = new Set<string>();
  for (const [key, value] of orderedEntries) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    const isPriority = PRIORITY_ATTRIBUTE_KEYS.includes(key.toLowerCase());
    if (
      !trimmed ||
      CSS_HEX_COLOR_PATTERN.test(trimmed) ||
      URL_VALUE_PATTERN.test(trimmed) ||
      (!isPriority &&
        Array.from(trimmed).length > MAX_NON_PRIORITY_OPTION_LENGTH) ||
      seenValues.has(trimmed)
    ) {
      continue;
    }
    seenValues.add(trimmed);
    orderedValues.push(trimmed);
  }

  const firstFittingAttr = orderedValues.find(
    (value) => Array.from(value).length <= 100
  );
  const firstFittingCodePoints = firstFittingAttr
    ? Array.from(firstFittingAttr).length
    : 0;
  const maxBaseLength =
    firstFittingCodePoints > 0
      ? Math.max(1, 150 - 3 - firstFittingCodePoints)
      : 150;

  let variantName = Array.from(productName).slice(0, maxBaseLength).join('');
  let hasAppendedAttribute = false;

  for (const trimmed of orderedValues) {
    const separator = hasAppendedAttribute ? ' / ' : ' - ';
    const candidate = `${variantName}${separator}${trimmed}`;
    if (Array.from(candidate).length <= 150) {
      variantName = candidate;
      hasAppendedAttribute = true;
    }
  }

  return variantName;
}
