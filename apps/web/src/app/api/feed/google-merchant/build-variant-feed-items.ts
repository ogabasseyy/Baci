import { toGoogleListingCondition } from '@baci/shared/lib';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { collectOfferClaimedImageUrls } from '@/lib/collect-offer-claimed-image-urls';
import {
  type FeedImageManifestEntry,
  resolveGmcAdditionalImages,
  resolveGmcPrimaryImage,
} from '@/lib/gmc-feed-images';
import { isOfferClaimedImage } from '@/lib/is-offer-claimed-image';
import { productManufacturerIdentifiers } from '@/lib/variant-product-identifiers';
import { escapeXml } from '@/lib/xml-utils';
import { buildFeedDescription } from './build-feed-description';
import {
  buildGoogleColorXml,
  buildGoogleProductDetailXml,
  formatPositiveGb,
} from './build-product-detail-xml';
import { buildVariantTitle } from './build-variant-title';
import { distinguishFeedDescriptions } from './distinguish-feed-descriptions';
import { getFeedStockCount } from './feed-stock';
import type {
  FeedProduct,
  FeedVariant,
  GoogleMerchantListing,
} from './feed-types';
import { resolveFeedFinish } from './resolve-feed-finish';

export interface VariantFeedInput {
  merchantId?: string;
  product: FeedProduct;
  variants: FeedVariant[];
  manifest: FeedImageManifestEntry[];
  productUrl: string;
  currency: string;
  brand: string;
  platform: 'google' | 'facebook';
  familyRow?: boolean;
  collectListing?: (listing: GoogleMerchantListing) => void;
  renderXml?: boolean;
  onMissingImage?: (variantId: string) => void;
}

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim() : '';
const canonicalAttributes = (
  variant: FeedVariant,
  finish?: ReturnType<typeof resolveFeedFinish>
): Record<string, string | number> => {
  const entries = Object.entries(variant.attributes || {});
  const normalizedEntries = entries.map(
    ([key, value]) =>
      [
        key
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_'),
        // Finite numbers survive for the detail builder, which formats
        // capacities such as storage itself; anything else must be text.
        typeof value === 'number' && Number.isFinite(value)
          ? value
          : text(value),
      ] as const
  );
  const normalized = Object.fromEntries(normalizedEntries);
  const name = finish
    ? finish.name
    : text(normalized.color) || text(normalized.colour);
  const hex = finish
    ? finish.hex
    : text(normalized.color_hex) ||
      text(normalized.colour_hex) ||
      text(normalized.colourhex) ||
      text(normalized.colorhex);
  return {
    ...Object.fromEntries(
      normalizedEntries.filter(
        ([key, value]) =>
          (typeof value === 'number' || text(value)) &&
          ![
            'color',
            'colour',
            'color_hex',
            'colour_hex',
            'colourhex',
            'colorhex',
            'variantid',
            'variant_id',
            'condition',
          ].includes(key)
      )
    ),
    ...(name ? { color: name } : {}),
    ...(hex ? { color_hex: hex } : {}),
  };
};
// Keep numeric feed capacities consistent with the product detail XML.
// Do not change the original attributes used for titles, images or links.
function descriptionAttributes(attributes: Record<string, string | number>) {
  const normalized = { ...attributes };
  for (const key of ['ram', 'memory', 'storage', 'storage_capacity', 'rom']) {
    const value = normalized[key];
    if (typeof value === 'number') normalized[key] = formatPositiveGb(value);
  }
  return normalized;
}

/** A row must describe one purchasable SKU, never a mixture of family fields. */
export function buildVariantFeedItems(input: VariantFeedInput): string {
  const { product, variants, manifest, productUrl, currency, brand, platform } =
    input;
  const ogabassey = input.merchantId === OGABASSEY_MERCHANT_ID;
  const finishes = new Map(
    [...(product.variants ?? []), ...variants].map(
      (variant) =>
        [variant, ogabassey ? resolveFeedFinish(variant) : undefined] as const
    )
  );
  // A placeholder alone never proves a match for borrowing a sibling image.
  const color = (variant: FeedVariant) => {
    const finish = finishes.get(variant);
    const attributes = canonicalAttributes(variant, finish);
    const name = text(attributes.color).toLowerCase();
    const hex = text(attributes.color_hex).toLowerCase();
    if (name) return `color:${name}`;
    if (hex) return `color_hex:${hex}`;
    return finish?.supplied ? `unknown:${variant.id}` : '';
  };
  const colors = new Map(
    (product.variants || []).map((variant) => [variant.id, color(variant)])
  );
  // An unpictured sibling can still establish a catalogue colour axis.
  const hasVariantColors = [...finishes.values()].some(
    (finish) => finish?.name || finish?.hex
  );
  const options = ogabassey
    ? variants.map((variant) =>
        canonicalAttributes(variant, finishes.get(variant))
      )
    : [];
  const varies = (key: string) =>
    new Set(options.map((v) => text(v[key]).toLowerCase()).filter(Boolean))
      .size > 1;
  const titleOptions = ogabassey
    ? { display: varies('display'), warranty: varies('warranty') }
    : undefined;
  const rows = variants
    .map((variant, index) => {
      const condition = toGoogleListingCondition(variant.condition);
      const price = variant.price_override ?? variant.price ?? product.price;
      if (!variant.id || !condition || !Number.isFinite(price) || price <= 0)
        return null;

      let entries = manifest.filter((entry) => entry.variant_id === variant.id);
      if (!resolveGmcPrimaryImage(entries) && color(variant)) {
        entries = manifest.filter(
          (entry) =>
            entry.variant_id && colors.get(entry.variant_id) === color(variant)
        );
      }
      // A generic family image cannot prove the advertised colour.
      // Offer-owned imagery is excluded from the family fallback.
      if (!resolveGmcPrimaryImage(entries) && !color(variant)) {
        const claimed = collectOfferClaimedImageUrls(product.offers);
        entries = manifest.filter(
          (entry) =>
            !entry.variant_id && !isOfferClaimedImage(entry, claimed, manifest)
        );
      }
      const image = resolveGmcPrimaryImage(entries);
      if (!image) {
        if (!input.familyRow) input.onMissingImage?.(variant.id);
        return null;
      }

      const attributes =
        options[index] ?? canonicalAttributes(variant, finishes.get(variant));
      const url = new URL(productUrl);
      url.searchParams.set('variantId', variant.id);
      url.searchParams.set(
        'condition',
        variant.condition === 'open_box' ? 'open_box' : condition
      );
      for (const key of Object.keys(attributes)
        .filter(
          (key) => !['gtin', 'mpn', 'variantid', 'variant_id'].includes(key)
        )
        .sort()) {
        // Links carry string merchandising values only; numerics survive
        // in variant_attributes for the detail builder.
        const value = attributes[key];
        if (typeof value !== 'string') continue;
        url.searchParams.set(key, value);
      }
      const stock = getFeedStockCount(product, variant);
      const availability = stock > 0 ? 'in_stock' : 'out_of_stock';
      const boundedTitle = buildVariantTitle(
        product.name,
        attributes,
        variant.condition === 'open_box'
          ? 'Open Box'
          : condition === 'refurbished'
            ? 'Refurbished'
            : condition === 'used'
              ? 'Used'
              : 'New',
        titleOptions
      );
      const id = input.familyRow ? product.id : variant.id;
      const listingUrl = url.toString();
      input.collectListing?.({
        id,
        product,
        variant,
        imageUrl: image,
        url: listingUrl,
        title: boundedTitle,
        price,
        stock,
      });
      if (input.renderXml === false) return null;

      const identifiers =
        productManufacturerIdentifiers.resolveVariantProductIdentifiers(
          variant.attributes
        );
      const variantProduct = {
        ...product,
        variant_attributes: ogabassey
          ? descriptionAttributes(attributes)
          : attributes,
        // Let the spec validators read the SKU first. Never fall back to a
        // parent finish when the SKU value is absent or rejected.
        ...(hasVariantColors && {
          color: undefined,
          product_key_specs: product.product_key_specs && {
            ...product.product_key_specs,
            available_colors: undefined,
          },
        }),
      };
      const compareAt = variant.compare_at_price;
      const prices =
        typeof compareAt === 'number' &&
        Number.isFinite(compareAt) &&
        compareAt > price
          ? `<g:price>${compareAt.toFixed(2)} ${currency}</g:price>\n<g:sale_price>${price.toFixed(2)} ${currency}</g:sale_price>`
          : `<g:price>${price.toFixed(2)} ${currency}</g:price>`;
      // Missing identifiers mean unknown, not that the manufacturer assigned none.
      const gtin = text(identifiers.gtin);
      const mpn = text(identifiers.mpn);
      return {
        attributes: variantProduct.variant_attributes,
        condition: variant.condition,
        description: buildFeedDescription(variantProduct),
        render: (description: string) =>
          [
            '    <item>',
            `<g:id>${escapeXml(id)}</g:id>`,
            input.familyRow
              ? ''
              : `<g:item_group_id>${escapeXml(product.id)}</g:item_group_id>`,
            `<g:title>${escapeXml(boundedTitle)}</g:title>`,
            `<g:description>${escapeXml(description)}</g:description>`,
            `<g:link>${escapeXml(listingUrl)}</g:link>`,
            `<g:canonical_link>${escapeXml(productUrl)}</g:canonical_link>`,
            `<g:image_link>${escapeXml(image)}</g:image_link>`,
            ...[...new Set(resolveGmcAdditionalImages(entries))]
              .filter((url) => url !== image)
              .map(
                (imageUrl) =>
                  `<g:additional_image_link>${escapeXml(imageUrl)}</g:additional_image_link>`
              ),
            `<g:availability>${platform === 'facebook' ? availability.replaceAll('_', ' ') : availability}</g:availability>`,
            `<g:quantity>${stock}</g:quantity>`,
            prices,
            `<g:brand>${escapeXml(brand)}</g:brand>`,
            `<g:condition>${condition}</g:condition>`,
            gtin ? `<g:gtin>${escapeXml(gtin)}</g:gtin>` : '',
            mpn ? `<g:mpn>${escapeXml(mpn)}</g:mpn>` : '',
            gtin || mpn ? '<g:identifier_exists>yes</g:identifier_exists>' : '',
            buildGoogleColorXml(variantProduct),
            buildGoogleProductDetailXml(variantProduct),
            product.google_product_category
              ? `<g:google_product_category>${escapeXml(product.google_product_category)}</g:google_product_category>`
              : '',
            product.categories?.name || product.category
              ? `<g:product_type>${escapeXml(product.categories?.name || product.category || '')}</g:product_type>`
              : '',
            product.weight_value && product.weight_unit
              ? `<g:shipping_weight>${product.weight_value} ${product.weight_unit}</g:shipping_weight>`
              : '',
            '    </item>',
          ]
            .filter(Boolean)
            .map((line) =>
              line.startsWith('    <') ? line : `        ${line}`
            )
            .join('\n'),
      };
    })
    .filter((row) => row !== null);
  const descriptions = distinguishFeedDescriptions(input.merchantId, rows);
  return rows
    .map((row, index) => row.render(descriptions[index] ?? row.description))
    .join('\n');
}
