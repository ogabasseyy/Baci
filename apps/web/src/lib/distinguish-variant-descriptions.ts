import { MAX_VARIANT_DESCRIPTION_LENGTH } from '@/config/variant-description';
import { getNormalizedVariantAttribute } from './product-schema-attribute';
import type { ProductVariant } from './products';

type Variant = Pick<ProductVariant, 'attributes'>;

// The storefront exposes more options than the compact base description.
// Read only complete, recognisable values, never raw model or supplier notes.
function details({ attributes }: Variant) {
  function read(key: string, format: RegExp) {
    const value = getNormalizedVariantAttribute(attributes, [key]);
    if (!value || value.length > 90) return undefined;
    return value.match(format)?.[1];
  }
  const configuration = read(
    'configuration',
    /^(Standard|Premium|Option [A-Z])$/i
  );
  const warranty = read('warranty', /^([1-5])-year$/i);
  const series = read('series', /^(Premium)$/i);
  return [
    read('model', /^(HP OmniBook Ultra Flip \d{2}-[a-z]{2}\d{4}[a-z]{2,3})$/i),
    read(
      'processor',
      /^(Intel Core Ultra [579] \d{3}[a-z]) Processor \((?:Series \d, )?up to \d\.\d{1,2}GHz\)$/i
    ),
    read(
      'display_type',
      /^((?:FHD|UHD) Laptop|\d{2}(?:\.\d)?-inch (?:FHD|UHD) Touchscreen 2-in-1)$/i
    ),
    read(
      'display',
      /^(\d{2}(?:\.\d)?(?:-inch|") (?:FHD|UHD) (?:\(\d{3,4}[×x]\d{3,4}\) |\d{2,3}Hz )?IPS-level(?: Display)?)$/i
    ),
    read('graphics', /^((?:Integrated|Intel Iris Xe) Graphics)$/i),
    read('gpu', /^(\d{1,2}GB (?:VRAM|Radeon))$/i)?.replace(/vram$/i, 'VRAM'),
    configuration &&
      (/^Option /i.test(configuration)
        ? configuration
        : `${configuration} configuration`),
    warranty && `${warranty}-year warranty option`,
    read('resolution', /^(HD|FHD|UHD|4K|8K)$/i),
    series && `${series} series`,
    read('features', /^(HDR, AirPlay)$/i),
  ];
}

/** Leave already distinct descriptions and variants without public text alone. */
export function distinguishVariantDescriptions(
  variants: readonly Variant[],
  descriptions: readonly (string | undefined)[]
) {
  const originals = new Set<string>();
  const repeated = new Set<string>();
  for (const text of descriptions) {
    if (!text) continue;
    if (originals.has(text)) repeated.add(text);
    originals.add(text);
  }
  if (!repeated.size) return descriptions;
  return descriptions.map((text, index) => {
    const variant = variants[index];
    if (!text || !variant || !repeated.has(text)) return text;
    let result = text;
    for (const detail of details(variant)) {
      if (!detail || result.slice(0, -1).split(', ').includes(detail)) continue;
      const next = `${result.slice(0, -1)}, ${detail}.`;
      if (
        next.length <= MAX_VARIANT_DESCRIPTION_LENGTH &&
        !originals.has(next)
      ) {
        result = next;
      }
    }
    return result;
  });
}
