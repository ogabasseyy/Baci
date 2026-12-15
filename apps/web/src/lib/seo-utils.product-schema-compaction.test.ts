import { describe, expect, it } from 'vitest';
import { buildOgabasseyProductSpecData } from '@/components/storefront/ogabassey/product-spec-data';
import { collectProductSchemaSpecProperties } from './collect-product-schema-spec-properties';
import { generateStorefrontProductSchema } from './generate-storefront-product-schema';
import { buildOfferShippingDetailsFromRates } from './product-schema-shipping';
import type { Product, ProductCondition, ProductVariant } from './products';
import { safeJsonLdStringify } from './sanitize-json-ld';
import { makeSeoProduct } from './seo-utils-product-schema-test-helper';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

const trustProfile: MerchantTrustProfile = {
  socialLinks: {},
  derivedLinks: {},
  returnPolicy: {
    summary: '14-day return window for defective items.',
    windowDays: 14,
    returnMethod: 'in_store',
    returnFees: 'free',
    localRoute: '/returns',
  },
  shippingPolicy: {
    summary: 'Nationwide delivery across Nigeria.',
    regions: ['NG'],
    handlingDaysMin: 0,
    handlingDaysMax: 1,
    transitDaysMin: 1,
    transitDaysMax: 3,
    shippingFeeType: 'calculated',
    localRoute: '/shipping',
  },
};

const sampleShippingDetails = buildOfferShippingDetailsFromRates(
  [{ addressCountry: 'NG', price: 4900, currency: 'NGN' }],
  trustProfile
);

function makeRealisticIphone13VariantPdp(): Product {
  const colors = ['Starlight', 'Midnight', 'Green', 'Blue'] as const;
  const storages = [
    { label: '128GB', basePrice: 397_727.28 },
    { label: '256GB', basePrice: 437_500 },
    { label: '512GB', basePrice: 515_000 },
  ] as const;
  const conditions: ProductCondition[] = ['used', 'open_box', 'new'];
  const cdnBase = 'https://cdn.ogabassey.com/core-assets/products/iphone-13';

  const variants: ProductVariant[] = colors.flatMap((color, cIdx) =>
    storages.map((storage, sIdx) => {
      const idx = cIdx * storages.length + sIdx;
      const condition = conditions[idx % conditions.length];
      const slug = color.toLowerCase();
      return {
        id: `057ab042-f11b-497c-86d5-66de92cebdf${idx.toString(16)}`,
        product_id: 'prod-iphone-13',
        merchant_id: 'merchant-ogabassey',
        condition,
        price_override: storage.basePrice + (condition === 'new' ? 120_000 : 0),
        stock_quantity: 4,
        primary_image: `${cdnBase}-${slug}.avif`,
        images: ['', '-back', '-side', '-box'].map(
          (suffix) => `${cdnBase}-${slug}${suffix}.avif`
        ),
        attributes: {
          color,
          storage: storage.label,
          ram: '4GB',
          pn: `MLPG3LL-${idx}`,
          specifications:
            '6.1-inch Super Retina XDR OLED, Apple A15 Bionic, Dual 12MP Camera, 5G Connectivity',
        },
      };
    })
  );

  const baseProduct = makeSeoProduct({
    id: 'prod-iphone-13',
    name: 'iPhone 13',
    slug: 'iphone-13',
    brand: 'Apple',
    category: 'Smartphones',
    category_slug: 'smartphones',
    color: 'Midnight',
    price: 397_727.28,
    description:
      'The iPhone 13 features a 6.1-inch Super Retina XDR OLED display, Apple A15 Bionic chip, dual 12MP camera system with sensor-shift OIS, and 5G connectivity.',
    images: colors.map((c, order) => ({
      url: `https://cdn.ogabassey.com/core-assets/products/iphone-13-${c.toLowerCase()}.avif`,
      alt: `iPhone 13 ${c}`,
      order,
    })),
    product_key_specs: {
      network_technology: '5G NR, Gigabit LTE, GSM/EDGE',
      has_5g: true,
      has_nfc: true,
      has_ois: true,
      dimensions_mm: '146.7 x 71.5 x 7.65',
      weight_g: 174,
      build_materials: 'Ceramic Shield front, glass back and aluminum design',
      ip_rating: 'IP68',
      sim_type: 'Nano SIM + eSIM',
      display_type: 'Super Retina XDR OLED',
      screen_size_inches: 6.1,
      display_resolution: '2532 x 1170',
      refresh_rate_hz: 60,
      display_ppi: 460,
      display_peak_brightness: 1200,
      chipset: 'Apple A15 Bionic (5 nm)',
      cpu_cores: '6-core CPU',
      gpu: '4-core GPU',
      ram_gb: 4,
      storage_gb: 128,
      main_camera_mp: 12,
      has_dual_camera: true,
      front_camera_mp: 12,
      rear_camera_video: '4K video up to 60fps',
      has_stereo_speakers: true,
      has_headphone_jack: false,
      wifi_bands: 'Wi-Fi 6',
      bluetooth_version: '5.0',
      usb_type: 'Lightning',
      has_usb_otg: true,
      fingerprint_type: 'Face ID',
      battery_mah: 3240,
      charging_watt: 20,
      has_wireless_charging: true,
      wireless_charging_watt: 15,
    },
    specifications: [
      {
        category: 'General',
        items: [
          { label: 'Chip', value: 'A15 Bionic' },
          {
            label: 'Brightness',
            value: '800 nits typical, 1200 nits HDR peak',
          },
          { label: 'Storage options', value: '128GB, 256GB, 512GB' },
          { label: 'Connector', value: 'Lightning' },
          {
            label: 'Rear camera',
            value: 'Dual 12MP Main and Ultra Wide cameras',
          },
          { label: 'Front camera', value: '12MP TrueDepth camera' },
          {
            label: 'Fast charge',
            value: 'Up to 50% in 30 minutes with 20W adapter',
          },
          { label: 'Connectivity', value: '5G, Wi-Fi 6, Bluetooth 5.0, NFC' },
        ],
      },
    ],
    has_variants: true,
    variants,
  });

  const derived = buildOgabasseyProductSpecData(baseProduct);
  return { ...baseProduct, specifications: derived.detailedSpecs };
}

describe('PDP ProductGroup & multi-condition Offer JSON-LD payload compaction', () => {
  it('deduplicates sub-entities, caps variant gallery bloat, strips internal name tokens, and eliminates duplicate spec concepts on a 12-variant iPhone 13 PDP', () => {
    const product = makeRealisticIphone13VariantPdp();
    const schema = generateStorefrontProductSchema(
      product,
      'Ogabassey',
      'NGN',
      'NG',
      'https://ogabassey.com/logo.png',
      trustProfile,
      {
        acceptedPaymentMethods: [
          'Debit and credit card',
          'USSD',
          'Bank transfer',
          'Pay on delivery',
        ],
        merchantBaseUrl: 'https://ogabassey.com',
        productUrl: 'https://ogabassey.com/smartphones/iphone-13',
        shippingDetails: sampleShippingDetails,
      }
    );
    const serialized = safeJsonLdStringify(schema);
    const byteLength = Buffer.byteLength(serialized, 'utf8');
    const variants = schema.hasVariant as Record<string, unknown>[];
    const propNames = (
      (schema.additionalProperty ?? []) as { name: string }[]
    ).map((p) => p.name);

    expect(propNames).toContain('Connectivity');
    expect(schema['@type']).toBe('ProductGroup');
    expect(variants).toHaveLength(12);
    expect(schema).not.toHaveProperty('color');
    expect(variants[0]?.description).toBe(
      'Used, 128GB storage, 4GB RAM, Starlight.'
    );
    expect(variants[0]?.name).toBe('iPhone 13 - Starlight / 128GB / 4GB');
    expect(schema.image).toHaveLength(4);
    expect(
      variants.every((v) => Array.isArray(v.image) && v.image.length === 1)
    ).toBe(true);
    for (const token of [
      '"@type":"Organization"',
      '"@type":"OfferShippingDetails"',
      '"@type":"MerchantReturnPolicy"',
      '"acceptedPaymentMethod"',
    ]) {
      expect(serialized.split(token)).toHaveLength(2);
    }
    for (const redundantLabel of 'Type|Size|Capacity|Wired Charging|Fast charge|Chip|Connector|Rear camera|Front camera|Storage options|Brightness|Internal Storage|Colors'.split(
      '|'
    )) {
      expect(propNames).not.toContain(redundantLabel);
    }
    expect(schema.additionalProperty).toContainEqual({
      '@type': 'PropertyValue',
      name: 'RAM',
      value: '4GB',
    });
    const multiRamProduct: Product = {
      ...product,
      variants: product.variants?.map((v, i) => ({
        ...v,
        attributes: { ...v.attributes, ram: i % 2 === 0 ? '4GB' : '8GB' },
      })),
    };
    const multiRamProps = (
      (generateStorefrontProductSchema(multiRamProduct, 'Ogabassey', 'NGN')
        .additionalProperty ?? []) as { name: string }[]
    ).map((p) => p.name);
    expect(multiRamProps).not.toContain('RAM');
    expect(multiRamProps).not.toContain('Internal Storage');
    expect(byteLength).toBeLessThan(15_000);
  });

  it('deduplicates Organization, OfferShippingDetails, and MerchantReturnPolicy via @id across multi-condition Product.offers', () => {
    const conditionOfferProduct = makeSeoProduct({
      id: 'prod-iphone-13-cond',
      name: 'iPhone 13 128GB',
      slug: 'iphone-13-128gb',
      brand: 'Apple',
      has_condition_offers: true,
      offers: [
        { id: 'off-new', condition: 'new', price: 620_000, stock_quantity: 3 },
        {
          id: 'off-2',
          condition: 'open_box',
          price: 500_000,
          stock_quantity: 2,
        },
        { id: 'off-3', condition: 'used', price: 420_000, stock_quantity: 5 },
      ],
    });
    const productUrl = 'https://ogabassey.com/smartphones/iphone-13-128gb';
    const schema = generateStorefrontProductSchema(
      conditionOfferProduct,
      'Ogabassey',
      'NGN',
      'NG',
      undefined,
      trustProfile,
      {
        acceptedPaymentMethods: ['Debit and credit card', 'Bank transfer'],
        merchantBaseUrl: 'https://ogabassey.com',
        productUrl,
        shippingDetails: sampleShippingDetails,
      }
    );
    const serialized = safeJsonLdStringify(schema);
    const offers = schema.offers as Record<string, unknown>[];

    expect(schema['@type']).toBe('Product');
    expect(offers).toHaveLength(3);
    for (const token of [
      '"@type":"Organization"',
      '"@type":"OfferShippingDetails"',
      '"@type":"MerchantReturnPolicy"',
    ]) {
      expect(serialized.split(token)).toHaveLength(2);
    }
    expect(offers[1]?.seller).toEqual({
      '@id': 'https://ogabassey.com/#online-store',
    });
    expect(offers[1]?.shippingDetails).toEqual({
      '@id': `${productUrl}#shipping-policy`,
    });
    expect(offers[1]?.hasMerchantReturnPolicy).toEqual({
      '@id': `${productUrl}#return-policy`,
    });
  });
});

it('keeps distinct properties that share long values and extra connectivity features', () => {
  const product = makeRealisticIphone13VariantPdp();
  const properties = collectProductSchemaSpecProperties({
    ...product,
    specifications: [
      {
        category: 'Features',
        items: [
          {
            label: 'Front camera features',
            value: 'HDR, panorama, night mode',
          },
          { label: 'Rear camera features', value: 'HDR, panorama, night mode' },

          { label: 'Connectivity', value: 'Wi-Fi 6, Bluetooth 5.0, NFC, GPS' },
        ],
      },
    ],
  }).getProperties();
  expect(properties.map((property) => property.name)).toEqual(
    expect.arrayContaining([
      'Front camera features',
      'Rear camera features',
      'Connectivity',
    ])
  );
});
