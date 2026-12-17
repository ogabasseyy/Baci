import { createHash } from 'node:crypto';
import type { JumiaCanonicalPreflightInput } from './prepare-product-feed-types';

export const NOW = Date.UTC(2026, 11, 17, 12);

export function id(index: number) {
  return `abcdef12-1111-4111-8111-${index.toString(16).padStart(12, '0')}`;
}

export function fixture() {
  const scope = {
    merchantId: id(1),
    integrationId: id(2),
    authorizationId: id(3),
    environment: 'staging',
    grantRevision: '2',
    shopId: id(4),
    businessClientCode: 'NG-RETAIL',
    countryCode: 'NG',
    localCurrency: 'NGN',
  } as const;

  function input(
    index: number,
    categoryCode: number
  ): JumiaCanonicalPreflightInput {
    const imageId = id(30 + index);
    return {
      merchantId: scope.merchantId,
      selectionId: id(8),
      sourceCategoryId: id(9),
      sourceVersion: (index === 1 ? 'b' : 'c').repeat(64),
      source: {
        contractVersion: 1,
        product: {
          id: id(20 + index),
          merchantId: scope.merchantId,
          status: 'active',
          hasVariants: false,
          variantModel: null,
          updatedAt: '2026-10-01T00:00:00Z',
          name: 'Nintendo Switch OLED Console',
          description: 'A handheld gaming console with a bright OLED display.',
          sku: `SOURCE-${index}`,
          exportImages: [],
          price: 300,
          stock: 5,
          stockQuantity: 5,
          manageStock: true,
          inventoryTrackingPolicy: 'off',
          inventoryAnchorVariantId: null,
          condition: 'new',
          weightValue: 0.5,
          weightUnit: 'kg',
          categoryId: id(9),
        },
        categoryMemberships: [{ id: id(9), name: 'Gaming', isActive: true }],
        variants: [],
        images: [
          {
            id: imageId,
            variantId: null,
            status: 'verified',
            verifiedUrl: 'https://images.example.test/switch.jpg',
            verifiedFormat: 'jpg',
            isPrimary: true,
            position: 0,
            verifiedAt: '2026-10-01T00:00:00Z',
            updatedAt: '2026-10-01T00:00:00Z',
          },
        ],
      },
      destination: {
        shopId: scope.shopId,
        businessClientCode: scope.businessClientCode,
        countryCode: scope.countryCode,
        localCurrency: scope.localCurrency,
      },
      mapping: {
        category: {
          code: categoryCode,
          name: 'Gaming / Consoles',
          attributeSetId: id(40 + index),
          activeLeaf: true,
          availableForDestination: true,
        },
        brand: { code: 456, name: 'Nintendo', availableForDestination: true },
        attributes: [
          {
            code: 1,
            name: 'short_description',
            description: 'Highlights',
            type: 0,
            mandatory: false,
            variation: false,
            translatable: false,
          },
        ],
        values: {},
        categoryConfirmed: true,
        bullets: [
          'Play games at home and on the go',
          'Vibrant OLED display',
          'Comfortable handheld controls',
          'Connects to a television',
        ],
      },
      evidence: {
        providerClassification: 'non-3c',
        globalPrice: { currency: 'USD', value: 12 },
        images: {
          [imageId]: {
            publiclyReachable: true,
            byteSize: 1000,
            width: 1000,
            height: 1000,
            qualityAccepted: true,
          },
        },
      },
    };
  }

  const selection = {
    batchId: id(5),
    epochId: id(6),
    proofId: id(7),
    scope,
    requestFingerprint: 'd'.repeat(64),
    sourceDigest: 'e'.repeat(64),
    inputs: [input(2, 456), input(1, 123)],
  };
  const { inputs, ...authority } = selection;

  function committed(
    packs: readonly { wireBody: string }[],
    firstSkus = ['SOURCE-1']
  ) {
    if (packs.length !== 2) throw new Error('Unexpected synthetic pack count');
    return {
      status: 'committed',
      frames: [0, 1].map((index) => ({
        ...structuredClone(authority),
        categoryCode: index === 0 ? 123 : 456,
        attributeSetId: id(41 + index),
        feedGroupId: id(50 + index),
        sellerSkus: index === 0 ? firstSkus : ['SOURCE-2'],
        wireSha256: createHash('sha256')
          .update(packs[index].wireBody, 'utf8')
          .digest('hex'),
        expiresAt: NOW + 5_000,
      })),
    };
  }

  return { selection: { ...authority, inputs }, committed };
}

export function withVariantFamily(input: JumiaCanonicalPreflightInput) {
  input.source.product.hasVariants = true;
  input.source.variants = [
    {
      id: id(81),
      attributes: { storage: '256 GB' },
      sku: 'A-256',
      priceOverride: null,
      stockQuantity: 4,
      inventoryTrackingPolicy: 'inherit',
      condition: 'new',
      updatedAt: '2026-10-01T00:00:00Z',
      isInventoryAnchor: false,
    },
    {
      id: id(80),
      attributes: { storage: '128 GB' },
      sku: 'Z-128',
      priceOverride: null,
      stockQuantity: 7,
      inventoryTrackingPolicy: 'inherit',
      condition: 'new',
      updatedAt: '2026-10-01T00:00:00Z',
      isInventoryAnchor: false,
    },
  ];
  input.mapping.attributes.push({
    code: 2,
    name: 'Storage',
    description: 'Control product variation by storage capacity',
    type: 0,
    mandatory: true,
    variation: true,
    translatable: false,
  });
  input.mapping.variation = { sourceAttributeName: 'storage' };
}
