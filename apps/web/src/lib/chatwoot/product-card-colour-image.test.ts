import { expect, it, vi } from 'vitest';
import {
  merchantId,
  product,
  productId,
  project,
  variantId,
} from './product-card-projection.test-support';

it('uses the selected colour gallery when a card variant has no valid primary or gallery image', () => {
  const yellow = 'https://cdn.example.test/yellow.avif';
  const result = project(
    product({
      has_variants: true,
      color_images: { ' Yellow ': [yellow] },
      product_variants: [
        {
          id: variantId,
          product_id: productId,
          attributes: { color: 'yellow' },
          primary_image: 'data:bad',
          stock_quantity: 2,
          price_override: 300_000,
        },
      ],
    })
  );
  expect(result).toMatchObject({
    ok: true,
    product: { variants: [{ id: variantId, image: yellow }] },
  });
});

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createClient,
}));

import { buildVariantCartProduct } from '@/components/storefront/ogabassey/pdp/build-variant-cart-product';
import { createCriticalCartProduct } from '@/components/storefront/ogabassey/pdp/critical-cart-product';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { normalizeStorefrontProductVariants } from '@/lib/storefront-product-variants';
import { prepareChatwootProductCards } from './prepare-product-cards';

const yellow = 'https://cdn.example.test/yellow.avif';
function prepare(
  image?: string,
  fail = false,
  gallery?: Record<string, string[]>
) {
  const row = product({
    ...(gallery ? { color_images: gallery } : {}),
    has_variants: true,
    product_variants: [
      {
        id: variantId,
        product_id: productId,
        attributes: { color: 'Yellow' },
        primary_image: image,
        price_override: 300_000,
        stock_quantity: 1,
      },
    ],
  });
  const rpc = vi.fn().mockResolvedValue({
    data: [{ resolution_status: 'found', product_data: row }],
    status: 200,
    error: null,
  });
  const lookup = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    retry: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockReturnThis(),
    maybeSingle: vi
      .fn()
      .mockResolvedValue(
        fail
          ? { data: null, error: {} }
          : { data: { color_images: { Yellow: [yellow] } }, error: null }
      ),
  };
  const from = vi.fn(() => lookup);
  mocks.createClient.mockReturnValue({ from, rpc });
  return {
    lookup,
    from,
    read: () =>
      prepareChatwootProductCards(
        merchantId,
        [
          {
            name: row.name,
            slug: row.slug,
            currency: 'NGN',
            storeSlug: 'example',
          },
        ],
        'example'
      ),
  };
}
it('fills only missing variant photos in an actual prepared card when the PDP omits galleries', async () => {
  const { lookup, from, read } = prepare();
  const [card] = await read();
  expect(card.initialProduct?.variants[0]?.image).toBe(yellow);
  expect(from).toHaveBeenCalledWith('products');
  expect(lookup.select).toHaveBeenCalledWith('color_images');
  expect(lookup.eq).toHaveBeenCalledWith('merchant_id', merchantId);
  expect(lookup.eq).toHaveBeenCalledWith('id', productId);
  expect(lookup.eq).toHaveBeenCalledWith('status', 'active');
  expect(card.initialProduct).not.toHaveProperty('color_images');
});
it('does not query the gallery when the snapshot already has the photo', async () => {
  const { from, read } = prepare(yellow);
  expect((await read())[0].initialProduct?.variants[0]?.image).toBe(yellow);
  expect(from).not.toHaveBeenCalled();
});
it('preserves the card if the optional photo read fails', async () => {
  const { read } = prepare(undefined, true);
  expect((await read())[0].initialProduct?.variants[0]).toMatchObject({
    id: variantId,
    price: 300000,
  });
});

it('repairs a partial snapshot missing the requested colour', async () => {
  const { from, read } = prepare(undefined, false, {
    Black: ['https://cdn.example.test/black.avif'],
  });
  const [card] = await read();
  expect(from).toHaveBeenCalledTimes(1);
  expect(card.initialProduct?.variants[0].image).toBe(yellow);
});

it.each<Record<string, string[]>>([
  {},
  { Yellow: ['javascript:bad'] },
])('reads missing media if the entire gallery is unusable %j', async (gallery) => {
  const { from, read } = prepare(undefined, false, gallery);
  const [card] = await read();
  expect(from).toHaveBeenCalledTimes(1);
  expect(card.initialProduct?.variants[0].image).toBe(yellow);
});

it('projects the same missing photo through the real snapshot and critical product builder', async () => {
  const { from } = prepare('data:bad');
  const snapshot = await readStorefrontPdpCoreSnapshot(mocks.createClient(), {
    merchantId,
    productSlug: 'phone-15',
  });
  if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
    throw Error('missing snapshot');
  const row = snapshot.value.product;
  const variants = normalizeStorefrontProductVariants(
    row.product_variants as never,
    { merchantId, productId, parentStock: 1 }
  );
  const critical = createCriticalCartProduct({
    id: productId,
    name: 'Phone',
    status: 'active',
    price: 300000,
    brand: 'Phone',
    description: 'Phone',
    gtin: '',
    mpn: '',
    image: 'black',
    imageLarge: 'black',
    imageHint: '',
    manage_stock: true,
    stock: 1,
    variants,
  });
  const variant = critical.variants?.[0];
  if (!variant) throw Error('missing variant');
  expect(
    buildVariantCartProduct(critical, {
      variant,
      attributes: variant.attributes,
      color: 'Yellow',
      price: 300000,
    }).image
  ).toBe(yellow);
  expect(from).toHaveBeenCalledTimes(1);
  expect(row).not.toHaveProperty('color_images');
});
it('uses a matching gallery in the snapshot without another read', async () => {
  const { from, read } = prepare(undefined, false, { Yellow: [yellow] });
  expect((await read())[0].initialProduct?.variants[0].image).toBe(yellow);
  expect(from).not.toHaveBeenCalled();
});
