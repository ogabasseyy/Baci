import { expect, it, vi } from 'vitest';
import { withPdpVariantImages } from './storefront-pdp-variant-images';

const yellow = 'https://cdn.example.test/yellow.jpg';
const variant = { product_id: 'p', id: 'v', attributes: { Colour: 'Yellow' } };
const product = {
  id: 'p',
  merchant_id: 'm',
  status: 'active',
  product_variants: [variant],
};
function setup() {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    abortSignal: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: { color_images: { Yellow: [yellow] } },
      error: null,
    }),
  };
  const from = vi.fn(() => query);
  return { query, from, client: { from } as never };
}
it('checks the merchant, product, active status and variant bound before requesting media', async () => {
  const { from, client } = setup();
  for (const row of [
    { ...product, merchant_id: 'other' },
    { ...product, status: 'archived' },
    { ...product, product_variants: [{ ...variant, product_id: 'other' }] },
    {
      ...product,
      product_variants: Array.from({ length: 129 }, () => variant),
    },
  ]) {
    expect(await withPdpVariantImages(client, 'm', row)).toEqual(row);
  }
  expect(from).not.toHaveBeenCalled();
});
it('fills only missing photos and skips extra reads on complete snapshots', async () => {
  const { from, client, query } = setup();
  const result = await withPdpVariantImages(client, 'm', product);
  expect(result).toEqual({
    ...product,
    product_variants: [{ ...variant, primary_image: yellow }],
  });
  expect(await withPdpVariantImages(client, 'm', result)).toEqual(result);
  expect(from).toHaveBeenCalledTimes(1);
  expect(query.eq.mock.calls).toEqual([
    ['merchant_id', 'm'],
    ['id', 'p'],
    ['status', 'active'],
  ]);
  expect(query.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
});
it('retains the product when the optional gallery times out or the PDP budget is spent', async () => {
  const { from, client, query } = setup();
  expect(
    await withPdpVariantImages(client, 'm', product, AbortSignal.abort())
  ).toEqual(product);
  expect(from).not.toHaveBeenCalled();
  query.maybeSingle.mockRejectedValueOnce(new Error('timeout'));
  expect(await withPdpVariantImages(client, 'm', product)).toEqual(product);
  expect(from).toHaveBeenCalledTimes(1);
});
