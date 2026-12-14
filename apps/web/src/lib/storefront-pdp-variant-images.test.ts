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
    retry: vi.fn().mockReturnThis(),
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
    { ...product, product_variants: [{ ...variant, product_id: null }] },
    {
      ...product,
      product_variants: [{ id: 'v', attributes: variant.attributes }],
    },
    {
      ...product,
      product_variants: Array.from({ length: 129 }, () => variant),
    },
  ]) {
    expect(await withPdpVariantImages(client, 'm', row)).toEqual({
      product: row,
    });
  }
  expect(from).not.toHaveBeenCalled();
});
it('fills only missing photos and skips extra reads on complete snapshots', async () => {
  const { from, client, query } = setup();
  const controller = new AbortController();
  const deadline = controller.signal;
  const result = await withPdpVariantImages(client, 'm', product, deadline);
  expect(result.product).toEqual({
    ...product,
    product_variants: [{ ...variant, primary_image: yellow }],
  });
  expect(await withPdpVariantImages(client, 'm', result.product)).toEqual(
    result
  );
  expect(from).toHaveBeenCalledTimes(1);
  expect(query.eq.mock.calls).toEqual([
    ['merchant_id', 'm'],
    ['id', 'p'],
    ['status', 'active'],
  ]);
  expect(query.retry).toHaveBeenCalledWith(false);
  const mediaSignal = query.abortSignal.mock.calls[0][0];
  expect(mediaSignal).not.toBe(deadline);
  controller.abort();
  expect(mediaSignal.aborted).toBe(true);
});
it('retains the product when the optional gallery times out or the PDP budget is spent', async () => {
  const { from, client, query } = setup();
  expect(
    await withPdpVariantImages(client, 'm', product, AbortSignal.abort())
  ).toEqual({ product, mediaIncomplete: true });
  expect(from).not.toHaveBeenCalled();
  query.maybeSingle.mockRejectedValueOnce(new Error('timeout'));
  expect(await withPdpVariantImages(client, 'm', product)).toEqual({
    product,
    mediaIncomplete: true,
  });
  expect(from).toHaveBeenCalledTimes(1);
});
it('allows a bounded-build gallery to use its transport budget past one second', async () => {
  const { client, query } = setup();
  vi.useFakeTimers();
  try {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    query.maybeSingle.mockImplementationOnce(async () => {
      await pending;
      return { data: { color_images: { Yellow: [yellow] } }, error: null };
    });

    const result = withPdpVariantImages(client, 'm', product);
    await vi.advanceTimersByTimeAsync(1050);
    release();
    const resolved = await result;

    expect(query.abortSignal).not.toHaveBeenCalled();
    expect(resolved.product.product_variants).toMatchObject([
      { primary_image: yellow },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

it('preserves good photos and accepts a corrected gallery after a catalogue edit', async () => {
  const { client, query } = setup();
  const both = {
    ...product,
    product_variants: [
      variant,
      { ...variant, id: 'r', attributes: { Colour: 'Red' } },
    ],
  };
  const red = 'https://cdn.example.test/red.avif';
  query.maybeSingle
    .mockResolvedValueOnce({
      data: { color_images: { Yellow: [yellow], Red: ['javascript:bad'] } },
      error: null,
    })
    .mockResolvedValueOnce({
      data: { color_images: { Red: [red] } },
      error: null,
    });
  const partial = await withPdpVariantImages(client, 'm', both);
  expect(partial.mediaIncomplete).toBeUndefined();
  expect(partial.product.product_variants).toMatchObject([
    { primary_image: yellow },
    { id: 'r' },
  ]);
  const complete = await withPdpVariantImages(client, 'm', partial.product);
  expect(complete.mediaIncomplete).toBeUndefined();
  expect(complete.product.product_variants).toMatchObject([
    { primary_image: yellow },
    { primary_image: red },
  ]);
});
it('deduplicates equivalent colour axes and flags conflicting axes without guessing', async () => {
  const { client, from } = setup();
  const same = {
    ...variant,
    attributes: { color: 'Yellow', colour: ' "YELLOW" ' },
  };
  const conflict = {
    ...variant,
    id: 'r',
    attributes: { color: 'Yellow', colour: 'Red' },
    primary_image: yellow,
    images: [yellow],
  };
  const result = await withPdpVariantImages(client, 'm', {
    ...product,
    product_variants: [same, conflict],
  });
  expect(result.product.product_variants).toMatchObject([
    { primary_image: yellow },
    { primary_image: null, images: [] },
  ]);
  expect(result.mediaIncomplete).toBeUndefined();
  expect(from).toHaveBeenCalledTimes(1);
});

it('keeps verified media for a blank colour and avoids refetching stable negative results', async () => {
  const { client, query } = setup();
  const blank = {
    ...variant,
    attributes: { color: ' " " ' },
    primary_image: yellow,
  };
  const resolved = await withPdpVariantImages(client, 'm', {
    ...product,
    product_variants: [blank],
  });
  expect(resolved).toEqual({
    product: { ...product, product_variants: [blank] },
  });
  query.maybeSingle.mockResolvedValueOnce({
    data: { color_images: { Red: [yellow] } },
    error: null,
  });
  const absent = await withPdpVariantImages(client, 'm', product);
  expect(absent).toEqual({ product });
});
