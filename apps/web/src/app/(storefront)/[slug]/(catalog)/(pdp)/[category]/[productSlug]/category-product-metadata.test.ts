import { describe, expect, it, vi } from 'vitest';
import { buildCategoryProductMetadata } from './category-product-metadata';

vi.mock('@/lib/seo-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/seo-utils')>();
  return {
    ...actual,
    getIndexableRobotsMetadata: () => ({
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-snippet': 42,
      },
    }),
  };
});

describe('buildCategoryProductMetadata', () => {
  it('keeps the existing canonical product metadata shape', () => {
    const metadata = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        country: 'NG',
        is_published: true,
        slug: 'zorvexa',
      } as never,
      product: {
        name: 'Linen Shirt',
        slug: 'linen-shirt',
        description: 'A breathable linen shirt for warm days.',
        meta_description: null,
        meta_title: null,
        category: 'Fashion',
        categories: { name: 'Fashion', slug: 'fashion' },
        price: 12_000,
        status: 'active',
        images: ['https://cdn.example.com/linen-shirt.jpg'],
      } as never,
      storeSlug: 'zorvexa',
    });

    expect(metadata).toMatchObject({
      alternates: {
        canonical: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
      },
      robots: {
        index: true,
        follow: true,
        googleBot: { index: true, 'max-snippet': 42 },
      },
      openGraph: {
        url: 'https://zorvexa.usebaci.com/fashion/linen-shirt',
      },
    });
    expect(metadata.openGraph?.images).toMatchObject([
      { url: 'https://cdn.example.com/linen-shirt.jpg' },
    ]);
    expect(metadata.twitter?.images).toEqual([
      'https://cdn.example.com/linen-shirt.jpg',
    ]);
  });

  it('emits noindex for an unpublished resolved categorized product', () => {
    const metadata = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        slug: 'zorvexa',
        is_published: false,
      } as never,
      product: {
        name: 'Linen Shirt',
        slug: 'linen-shirt',
        status: 'active',
        category: 'Fashion',
        categories: { name: 'Fashion', slug: 'fashion' },
        description: 'A breathable linen shirt.',
        images: [],
      } as never,
      storeSlug: 'zorvexa',
    });

    expect(metadata.robots).toMatchObject({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, 'max-snippet': 42 },
    });
  });

  it('emits noindex when searchParams has an invalid variant_id or offer_id', () => {
    const baseProduct = {
      name: 'Linen Shirt',
      slug: 'linen-shirt',
      status: 'active',
      category: 'Fashion',
      categories: { name: 'Fashion', slug: 'fashion' },
      description: 'A breathable linen shirt.',
      images: [],
      variants: [
        {
          id: 'variant-1',
          attributes: { size: 'M' },
          condition: 'new',
          stock_quantity: 5,
        },
      ],
      offers: [
        {
          id: 'offer-1',
          condition: 'new',
          price: 12_000,
          status: 'active',
          stock_quantity: 5,
        },
      ],
    } as never;

    const metadataInvalidVariant = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        slug: 'zorvexa',
        is_published: true,
      } as never,
      product: baseProduct,
      searchParams: { variant_id: 'nonexistent-variant' },
      storeSlug: 'zorvexa',
    });

    expect(metadataInvalidVariant.robots).toMatchObject({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, 'max-snippet': 42 },
    });

    const metadataInvalidOffer = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        slug: 'zorvexa',
        is_published: true,
      } as never,
      product: baseProduct,
      searchParams: { offer_id: 'nonexistent-offer' },
      storeSlug: 'zorvexa',
    });

    expect(metadataInvalidOffer.robots).toMatchObject({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, 'max-snippet': 42 },
    });

    const metadataValidVariantQuery = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        slug: 'zorvexa',
        is_published: true,
      } as never,
      product: baseProduct,
      searchParams: { variantId: 'variant-1' },
      storeSlug: 'zorvexa',
    });

    expect(metadataValidVariantQuery.robots).toMatchObject({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, 'max-snippet': 42 },
    });

    const metadataConditionAndAttributeQuery = buildCategoryProductMetadata({
      baseUrl: 'https://zorvexa.usebaci.com',
      merchant: {
        business_name: 'Zorvexa',
        slug: 'zorvexa',
        is_published: true,
      } as never,
      product: baseProduct,
      searchParams: { condition: 'new', size: 'M' },
      storeSlug: 'zorvexa',
    });

    expect(metadataConditionAndAttributeQuery.robots).toMatchObject({
      index: false,
      follow: true,
      googleBot: { index: false, follow: true, 'max-snippet': 42 },
    });
  });

  it('keeps a long product title whole instead of cutting "Price in Nigeria" mid-word', () => {
    const metadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant: {
        business_name: 'Ogabassey',
        country: 'NG',
        is_published: true,
        slug: 'ogabassey',
      } as never,
      product: {
        name: 'Sony Alpha a7S III Mirrorless Camera Body',
        slug: 'sony-alpha-a7s-iii-mirrorless-camera-body',
        description: 'Full-frame mirrorless camera body.',
        meta_description: null,
        meta_title:
          'Sony Alpha a7S III Mirrorless Camera Body Price in Nigeria',
        category: 'Cameras',
        categories: { name: 'Cameras', slug: 'cameras' },
        price: 2_500_000,
        status: 'active',
        images: ['https://cdn.example.com/a7s3.jpg'],
      } as never,
      storeSlug: 'ogabassey.com',
    });

    expect(metadata.title).toEqual({
      absolute: 'Sony Alpha a7S III Mirrorless Camera Body Price in Nigeria',
    });
  });

  it('does not duplicate a live price prefix when meta_description already states a price', () => {
    const metadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant: {
        business_name: 'Ogabassey',
        country: 'NG',
        is_published: true,
        slug: 'ogabassey',
      } as never,
      product: {
        name: 'iPhone 13',
        slug: 'iphone-13',
        description: 'A15 Bionic smartphone.',
        meta_description:
          '₦437,500 on Ogabassey. Buy iPhone 13 with warranty, nationwide GIGL delivery, and flexible payment options across Nigeria.',
        meta_title: null,
        category: 'Smartphones',
        categories: { name: 'Smartphones', slug: 'smartphones' },
        price: 437_500,
        stock: 5,
        status: 'active',
        images: ['https://cdn.example.com/iphone-13.jpg'],
      } as never,
      storeSlug: 'ogabassey.com',
    });

    expect(metadata.description).not.toMatch(/₦437,500.*₦437,500/);

    const sameAmountNonRetailMetadata = buildCategoryProductMetadata({
      baseUrl: 'https://ogabassey.com',
      merchant: {
        business_name: 'Ogabassey',
        country: 'NG',
        is_published: true,
        slug: 'ogabassey',
      } as never,
      product: {
        name: 'USB-C Hub',
        slug: 'usb-c-hub',
        description: 'Multiport USB-C adapter.',
        meta_description:
          'Includes ₦25,000 cashback reward and fast nationwide delivery across Nigeria for laptops and tablets.',
        meta_title: 'USB-C Hub with ₦25,000 Cashback',
        category: 'Accessories',
        categories: { name: 'Accessories', slug: 'accessories' },
        price: 25_000,
        stock: 5,
        status: 'active',
        images: ['https://cdn.example.com/hub.jpg'],
      } as never,
      storeSlug: 'ogabassey.com',
    });

    expect(sameAmountNonRetailMetadata.description).toMatch(
      /^₦25,000 on Ogabassey\. Includes ₦25,000 cashback reward/
    );
    expect(sameAmountNonRetailMetadata.title).toEqual({
      absolute: 'USB-C Hub with ₦25,000 Cashback (₦25,000) | Ogabassey',
    });
  });
});
