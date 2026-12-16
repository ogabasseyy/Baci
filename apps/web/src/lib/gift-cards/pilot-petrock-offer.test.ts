import { afterEach, expect, it, vi } from 'vitest';
import { PILOT_PRODUCT_ID } from './get-pilot-gift-card-offer';
import { readPilotPetrockOffer } from './pilot-petrock-offer';

const getAccount = vi.hoisted(() => vi.fn());
vi.mock('../imei-providers/petrock/petrock-client', () => ({
  createPetrockClient: () => ({ getAccount }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  [10.27, 20, true, []],
  [10.28, 20, false, []],
  ['10.27000', 20, true, []],
  ['10.27001', 20, false, []],
  ['10.27', 10, false, []],
  ['10.27', 10.26999, false, []],
  ['10.27', 10.27001, true, []],
  ['10.27', 20, false, [{ name: 'Email', type: 'text', required: true }]],
])('checks price %s and balance %s before placement', async (price, balance, allowed, otherFields) => {
  getAccount.mockResolvedValue({
    ok: true,
    data: { currency: 'USD', balance },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        data: {
          currency: 'USD',
          product: {
            name: 'PlayStation Gift Card [PSN] USA $10',
            availability: 'in-stock',
            price,
            fields: [
              { name: 'Quantity', type: 'quantity', required: true },
              ...otherFields,
            ],
          },
        },
      })
    )
  );
  await expect(
    readPilotPetrockOffer(
      PILOT_PRODUCT_ID,
      'https://api.petrock.biz',
      'test-token'
    )
  ).resolves.toBe(allowed);
});

it('checks the supplier product ID, cost and denomination for the US $4 card', async () => {
  getAccount.mockResolvedValue({
    ok: true,
    data: { currency: 'USD', balance: 4.42 },
  });
  const productFetch = vi.fn().mockImplementation(async () =>
    Response.json({
      data: {
        currency: 'USD',
        product: {
          name: 'PlayStation Gift Card [PSN] USA $4',
          availability: 'in-stock',
          price: '4.4200',
          fields: [{ name: 'Quantity', type: 'quantity' }],
        },
      },
    })
  );
  vi.stubGlobal('fetch', productFetch);
  await expect(
    readPilotPetrockOffer('3633', 'https://api.petrock.biz', 'test-token')
  ).resolves.toBe(true);
  expect(productFetch).toHaveBeenCalledWith(
    'https://api.petrock.biz/products?product_id=3633',
    expect.anything()
  );
  await expect(
    readPilotPetrockOffer('2844', 'https://api.petrock.biz', 'test-token')
  ).resolves.toBe(false);
});

it.each([
  'out-of-stock',
  undefined,
])('does not quote stock status %s', async (availability) => {
  getAccount.mockResolvedValue({
    ok: true,
    data: { currency: 'USD', balance: 20 },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        data: {
          currency: 'USD',
          product: {
            name: 'PlayStation Gift Card [PSN] USA $10',
            price: '10.27',
            availability,
            fields: [{ name: 'Quantity', type: 'quantity' }],
          },
        },
      })
    )
  );
  await expect(
    readPilotPetrockOffer('2844', 'https://api.petrock.biz', 'test-token')
  ).resolves.toBe(false);
});
