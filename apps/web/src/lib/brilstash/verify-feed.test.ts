import { describe, expect, it, vi } from 'vitest';
import {
  brilStashFeedResponseSchema,
  toBrilStashFeedItem,
} from '../../schemas/brilstash-feed';
import { digestBrilStashPayload } from './catalogue-snapshot';
import { createBrilStashPageCorrelation } from './page-correlation';
import { verifyBrilStashFeed } from './verify-feed';

const payload = [
  {
    external_id: 'fixture-one',
    product_url: 'https://shop.example.invalid/products/phone',
    title: 'Phone',
    description: 'Condition New. Box contents Phone.',
    category: 'Phones',
    price_naira: 365000,
    stock_quantity: 0,
    images: [{ url: 'https://media.example.invalid/phone.jpg' }],
  },
];
const state = {
  installationId: 'a0000000-0000-4000-8000-000000000001',
  generationId: 'b0000000-0000-4000-8000-000000000001',
  credentialId: 'c0000000-0000-4000-8000-000000000001',
  catalogueRevision: '9',
  servingRevision: '3',
  credentialRevision: '2',
  payloadDigest: digestBrilStashPayload(payload),
  totalCount: 1,
};
const requestId = 'd0000000-0000-4000-8000-000000000001';
const target = new URL(
  'https://feed.example.invalid/partners/yield/brilpay/products?page=1&limit=100&min_price=0'
);
const bearer = 'S'.repeat(43);

function fixture(
  options: {
    category?: string;
    image?: string;
    price?: number;
    credentialId?: string;
    servingRevision?: string;
    credentialRevision?: string;
    total?: string;
  } = {}
) {
  const readState = vi
    .fn()
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({
      ...state,
      servingRevision: options.servingRevision ?? state.servingRevision,
      credentialRevision:
        options.credentialRevision ?? state.credentialRevision,
    });
  const { images, ...item } = payload[0];
  const fetchFeed = vi.fn(async () =>
    Response.json(
      [
        {
          ...item,
          category: options.category ?? 'Phones & Tablets',
          image_urls: [options.image ?? images[0].url],
          price_naira: options.price ?? payload[0].price_naira,
        },
      ],
      {
        headers: {
          'X-Request-Id': requestId,
          'X-Baci-Catalogue-Correlation': createBrilStashPageCorrelation(
            requestId,
            {
              ...state,
              credentialId: options.credentialId ?? state.credentialId,
            }
          ),
          'X-Total-Count': options.total ?? '1',
          'X-Total-Pages': '1',
        },
      }
    )
  );
  return { readState, fetchFeed, readApprovedPayload: async () => payload };
}

describe('full BrilStash feed verification', () => {
  it('returns a receipt for the exact full response and rejects redirects at fetch', async () => {
    const dependencies = fixture();
    await expect(
      verifyBrilStashFeed(target, bearer, dependencies)
    ).resolves.toEqual({ ...state, requestId, feedUrl: target.href });
    expect(dependencies.fetchFeed).toHaveBeenCalledWith(
      target,
      expect.objectContaining({
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${bearer}`,
        },
      })
    );
  });

  it('accepts probe state with equivalent values in a different key order', async () => {
    const dependencies = fixture();
    dependencies.readState
      .mockReset()
      .mockResolvedValueOnce(state)
      .mockResolvedValueOnce(
        Object.fromEntries(Object.entries(state).reverse())
      );
    await expect(
      verifyBrilStashFeed(target, bearer, dependencies)
    ).resolves.toMatchObject({ requestId });
  });

  it('preserves a valid receipt without cancelling a drained response', async () => {
    const cancel = vi
      .spyOn(ReadableStreamDefaultReader.prototype, 'cancel')
      .mockRejectedValue(new Error('transport cleanup failed'));
    try {
      await expect(
        verifyBrilStashFeed(target, bearer, fixture())
      ).resolves.toMatchObject({ requestId });
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      cancel.mockRestore();
    }
  });

  it.each([
    { image: 'https://media.example.invalid/other.jpg' },
    { category: 'Phones' },
    { category: 'Electronics & Accessories' },
    { price: 350000 },
    { total: '2' },
    { credentialId: 'c0000000-0000-4000-8000-000000000002' },
    { servingRevision: '4' },
    { credentialRevision: '3' },
  ])('rejects a mismatched or stale full feed after a change to %j', async (change) => {
    await expect(
      verifyBrilStashFeed(target, bearer, fixture(change))
    ).rejects.toThrow('BrilStash feed verification failed');
  });
});

it.each([
  'Phones & Tablets',
  'Laptops & Computers',
  'Headphones',
])('preserves %s', (category) => {
  expect(toBrilStashFeedItem({ ...payload[0], category }).category).toBe(
    category
  );
});

it('rejects a different approved source even if it projects to the same partner label', async () => {
  await expect(
    verifyBrilStashFeed(target, bearer, {
      ...fixture(),
      readApprovedPayload: async () => [
        { ...payload[0], category: 'Phones & Tablets' },
      ],
    })
  ).rejects.toThrow('BrilStash feed verification failed');
});

describe('Yield image projection', () => {
  const first = payload[0].images[0].url;
  const second = 'https://media.example.invalid/second.jpg';
  const snapshot = [
    {
      ...payload[0],
      category: 'Phones & Tablets',
      images: [{ url: first }, { url: second }],
    },
  ];
  const item = toBrilStashFeedItem(snapshot[0]);
  it('binds every URL and its position to the approved digest', () => {
    expect(item.image_urls).toEqual([first, second]);
    expect(brilStashFeedResponseSchema.parse([item])).toEqual(snapshot);
    const reversed = brilStashFeedResponseSchema.parse([
      { ...item, image_urls: [second, first] },
    ]);
    expect(digestBrilStashPayload(reversed)).not.toBe(
      digestBrilStashPayload(snapshot)
    );
  });
  it.each([
    { images: snapshot[0].images },
    { image_urls: [first, first] },
    { image_urls: [first, `${second}#crop`] },
    { image_urls: ['http://media.example.invalid/a.jpg'] },
  ])('rejects invalid image projections %j', (change) => {
    expect(
      brilStashFeedResponseSchema.safeParse([{ ...item, ...change }]).success
    ).toBe(false);
  });
});
