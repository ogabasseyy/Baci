import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { updateRouteTestHarness as harness } from './route.test-support';

describe('retained Jumia product update', () => {
  beforeEach(() => {
    harness.reset();
  });

  it.each([
    { acceptedStatus: false, expectedFeedIds: [], statusWrites: 0 },
    {
      acceptedStatus: true,
      expectedFeedIds: ['status-accepted'],
      statusWrites: 1,
    },
  ])('keeps only acknowledged status/price changes when price admission is denied (status accepted: $acceptedStatus)', async ({
    acceptedStatus,
    expectedFeedIds,
    statusWrites,
  }) => {
    const client = { shopId: 'shop-1', marketplaceKey: 'NG' };
    const denied = new JumiaRetainedTransportError({
      phase: 'not-sent',
      reason: 'admission',
    });
    const helpers = await vi.importActual<
      typeof import('./jumia-product-update-feeds')
    >('./jumia-product-update-feeds');
    harness.mocks.forIntegration.mockResolvedValue(client);
    harness.mocks.pushStatusUpdates.mockImplementation(
      helpers.pushStatusUpdates
    );
    harness.mocks.pushPriceUpdates.mockImplementation(helpers.pushPriceUpdates);
    vi.mocked(harness.loadCurrency).mockResolvedValue({
      ok: true,
      currency: 'NGN',
    });
    const { updatePrice, updateStatus } = harness.mocks;
    updateStatus.mockResolvedValue('status-accepted');
    updatePrice.mockResolvedValue('price-would-be-legacy');
    harness.mocks.bind.mockImplementationOnce(() => {
      if (!acceptedStatus) updateStatus.mockRejectedValueOnce(denied);
      updatePrice.mockRejectedValueOnce(denied);
      return true;
    });
    const request = harness.makeRequest({
      productId: harness.ids.PRODUCT_ID,
      integrationId: harness.ids.INTEGRATION_ID,
      overrides: { is_active: false, jumia_price: 1900 },
    });

    const response = await harness.post(request);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: false,
      feedIds: expectedFeedIds,
      errors: expect.arrayContaining([expect.stringContaining('Price update')]),
    });
    expect(harness.mocks.bind).toHaveBeenCalledWith(
      client,
      'product-update',
      request.signal
    );
    expect(updateStatus).toHaveBeenCalledOnce();
    expect(updatePrice).toHaveBeenCalledOnce();
    expect(harness.mocks.mappingUpdate).not.toHaveBeenCalled();
    expect(harness.mocks.statusRpc).toHaveBeenCalledTimes(statusWrites);
    if (acceptedStatus) {
      expect(harness.mocks.statusRpc).toHaveBeenCalledAfter(updateStatus);
    }
    expect(harness.mocks.rpc).not.toHaveBeenCalled();
  });

  it('preserves the accepted status feed when selected local persistence fails', async () => {
    harness.mocks.bind.mockReturnValue(true);
    harness.mocks.pushStatusUpdates.mockImplementation(
      (_client, _mappings, _active, feedIds: string[]) => {
        feedIds.push('status-accepted');
      }
    );
    harness.mocks.statusRpc.mockRejectedValueOnce(
      new Error('database unavailable')
    );
    const response = await harness.post(
      harness.makeRequest({
        productId: harness.ids.PRODUCT_ID,
        integrationId: harness.ids.INTEGRATION_ID,
        overrides: { is_active: false },
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: false,
      feedIds: ['status-accepted'],
      errors: [expect.stringMatching(/reconcile/i)],
    });
  });

  it.each([
    'superseded',
    'missing receipt',
    'success',
  ])('requires an atomic status claim before sending a price subset (%s)', async (outcome) => {
    const helpers = await vi.importActual<
      typeof import('./jumia-product-update-feeds')
    >('./jumia-product-update-feeds');
    const {
      data: [firstMapping],
    } = await harness.mocks.mappingsOrder();
    harness.mocks.mappingsOrder.mockResolvedValue({
      data: [
        firstMapping,
        {
          ...firstMapping,
          id: 'map-2',
          update_token: null,
          jumia_sku: 'SKU-2',
          jumia_seller_sku: 'SKU-2',
          jumia_product_id: 'JUMIA-2',
        },
      ],
      error: null,
    });
    harness.mocks.bind.mockReturnValue(true);
    harness.mocks.pushStatusUpdates.mockImplementation(
      helpers.pushStatusUpdates
    );
    harness.mocks.pushPriceUpdates.mockImplementation(helpers.pushPriceUpdates);
    harness.mocks.updateStatus.mockResolvedValue('status-accepted');
    harness.mocks.updatePrice.mockResolvedValue('price-accepted');
    // A stale mapping still counts as a matched row in the old REST write.
    harness.mocks.mappingUpdate.mockResolvedValue({ error: null, count: 2 });
    if (outcome !== 'success') {
      harness.mocks.statusRpc.mockResolvedValueOnce({
        error: outcome === 'superseded' ? { code: '40001' } : null,
        data: null,
      });
    }
    vi.mocked(harness.loadCurrency).mockResolvedValue({
      ok: true,
      currency: 'NGN',
    });

    const response = await harness.post(
      harness.makeRequest({
        productId: harness.ids.PRODUCT_ID,
        integrationId: harness.ids.INTEGRATION_ID,
        overrides: {
          is_active: false,
          jumia_prices: { 'SKU-2': 1900 },
          jumia_sale_price: 1500,
        },
      })
    );

    expect(response.status).toBe(200);
    expect(harness.mocks.updateStatus).toHaveBeenCalledOnce();
    expect(harness.mocks.statusRpc).toHaveBeenCalledWith(
      'apply_jumia_product_status_updates',
      expect.objectContaining({
        p_targets: [
          expect.objectContaining({ id: 'map-1', expected_token: 'token-0' }),
          expect.objectContaining({ id: 'map-2', expected_token: null }),
        ],
      })
    );
    expect(harness.mocks.mappingUpdate).not.toHaveBeenCalled();
    if (outcome === 'success') {
      expect(await response.json()).toMatchObject({
        success: true,
        feedIds: ['status-accepted', 'price-accepted'],
      });
      expect(harness.mocks.updatePrice).toHaveBeenCalledOnce();
      expect(harness.mocks.rpc).toHaveBeenCalledOnce();
      const statusToken = '00000000-0000-4000-8000-000000000123';
      const target = { id: 'map-2', expected_token: statusToken };
      expect(harness.mocks.rpc).toHaveBeenCalledWith(
        'apply_jumia_submitted_price_updates',
        expect.objectContaining({
          p_scalar: expect.objectContaining({ targets: [target] }),
          p_updates: [{ ...target, price: 1900 }],
          p_update_token: expect.not.stringMatching(statusToken),
        })
      );
    } else {
      expect(await response.json()).toMatchObject({
        success: false,
        feedIds: ['status-accepted'],
        errors: [expect.stringMatching(/reconcile.*before retrying/i)],
      });
      expect(harness.mocks.updatePrice).not.toHaveBeenCalled();
      expect(harness.mocks.rpc).not.toHaveBeenCalled();
    }
  });

  it('reports an unknown selected submission without implying it is safe to replay', async () => {
    harness.mocks.bind.mockReturnValue(true);
    const helpers = await vi.importActual<
      typeof import('./jumia-product-update-feeds')
    >('./jumia-product-update-feeds');
    harness.mocks.pushStatusUpdates.mockImplementation(
      helpers.pushStatusUpdates
    );
    harness.mocks.updateStatus.mockRejectedValueOnce(
      new JumiaRetainedTransportError({
        phase: 'attempted',
        reason: 'transport',
      })
    );
    const response = await harness.post(
      harness.makeRequest({
        productId: harness.ids.PRODUCT_ID,
        integrationId: harness.ids.INTEGRATION_ID,
        overrides: { is_active: false },
      })
    );

    expect(await response.json()).toMatchObject({
      success: false,
      feedIds: [],
      errors: [expect.stringMatching(/outcome is unknown.*before retrying/i)],
    });
    expect(harness.mocks.updateStatus).toHaveBeenCalledOnce();
    expect(harness.mocks.mappingUpdate).not.toHaveBeenCalled();
    expect(harness.mocks.statusRpc).not.toHaveBeenCalled();
  });
});
