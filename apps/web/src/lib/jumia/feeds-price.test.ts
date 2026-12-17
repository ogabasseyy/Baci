import { describe, expect, it, vi } from 'vitest';
import type { JumiaClient } from '@/lib/jumia/client';
import { updatePrice } from './feeds-price';

function client(response: unknown): JumiaClient {
  return {
    request: vi.fn().mockResolvedValue(response),
  } as unknown as JumiaClient;
}

describe('updatePrice', () => {
  it('validates and submits price updates', async () => {
    const mockClient = client({ feedId: 'FEED-PRICE' });
    const result = await updatePrice(mockClient, [
      {
        sellerSku: 'SKU-1',
        id: 'PRODUCT-1',
        price: { value: 100, currency: ' NGN ' },
      },
    ]);

    expect(result).toBe('FEED-PRICE');
    expect(mockClient.request).toHaveBeenCalledWith(
      'POST',
      '/feeds/products/price',
      expect.anything(),
      {
        products: [
          {
            sellerSku: 'SKU-1',
            id: 'PRODUCT-1',
            price: { value: 100, currency: 'NGN' },
          },
        ],
      }
    );
  });

  it('sends a numeric category with the existing global and business-client price payloads', async () => {
    const mockClient = client({ feedId: 'FEED-PRICE' });

    await updatePrice(mockClient, [
      {
        sellerSku: 'SKU-1',
        id: 'PRODUCT-1',
        category: 123,
        price: { value: 100, currency: ' NGN ' },
        businessClients: [
          {
            businessClientCode: 'CLIENT-1',
            price: { value: 90, currency: 'NGN' },
          },
        ],
      },
    ]);

    expect(mockClient.request).toHaveBeenCalledExactlyOnceWith(
      'POST',
      '/feeds/products/price',
      expect.anything(),
      {
        products: [
          {
            sellerSku: 'SKU-1',
            id: 'PRODUCT-1',
            category: 123,
            price: { value: 100, currency: 'NGN' },
            businessClients: [
              {
                businessClientCode: 'CLIENT-1',
                price: { value: 90, currency: 'NGN' },
              },
            ],
          },
        ],
      }
    );
  });

  it.each([
    { name: 'the legacy object shape', category: { code: 123 } },
    { name: 'a numeric string', category: '123' },
    { name: 'null', category: null },
    { name: 'zero', category: 0 },
    { name: 'a negative number', category: -1 },
    { name: 'NaN', category: Number.NaN },
    { name: 'infinity', category: Number.POSITIVE_INFINITY },
  ])('rejects $name as category before transport', async ({ category }) => {
    const mockClient = client({ feedId: 'FEED-PRICE' });
    const updates = [
      {
        sellerSku: 'SKU-1',
        id: 'PRODUCT-1',
        price: { value: 100, currency: 'NGN' },
        category,
      },
    ];

    await expect(
      updatePrice(mockClient, updates as Parameters<typeof updatePrice>[1])
    ).rejects.toThrow(/category/);
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  it('rejects invalid prices before making a provider request', async () => {
    const mockClient = client({ feedId: 'FEED-PRICE' });

    await expect(
      updatePrice(mockClient, [
        {
          sellerSku: 'SKU-1',
          id: 'PRODUCT-1',
          price: { value: -1, currency: 'NGN' },
        },
      ])
    ).rejects.toThrow('price.value must be a number >= 0');
    expect(mockClient.request).not.toHaveBeenCalled();
  });
});
