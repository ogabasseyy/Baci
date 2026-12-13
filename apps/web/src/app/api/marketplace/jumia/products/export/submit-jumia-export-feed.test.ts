import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createProduct } from '@/lib/jumia/feeds';
import { JumiaApiError } from '@/lib/jumia/helpers';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { logger } from '@/lib/logger';
import {
  finalizeJumiaExportReservation,
  releaseJumiaExportReservation,
} from './export-product-reservation';
import { markAmbiguousJumiaExport } from './mark-ambiguous-jumia-export';
import { submitJumiaExportFeed } from './submit-jumia-export-feed';
import { verifyJumiaExportMarketplaceScope } from './verify-jumia-export-marketplace-scope';

vi.mock('@/lib/jumia/feeds', () => ({
  createProduct: vi.fn(),
}));
vi.mock('./export-product-reservation', () => ({
  finalizeJumiaExportReservation: vi.fn(),
  markJumiaExportReservationForReconciliation: vi.fn(),
  releaseJumiaExportReservation: vi.fn(),
}));
vi.mock('./mark-ambiguous-jumia-export', () => ({
  markAmbiguousJumiaExport: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('./verify-jumia-export-marketplace-scope', () => ({
  verifyJumiaExportMarketplaceScope: vi.fn(),
}));

const retainedExport = {
  jumia: {} as never,
  supabase: { client: 'original-rls-session' } as never,
  merchantId: 'merchant-17',
  productId: 'product-21',
  shopId: 'shop-35',
  marketplaceKey: 'oauth:shop-35',
  exportName: 'Phone',
  brand: { code: 1, name: 'Generic' },
  category: { code: 2 },
  exportVariations: [
    { sellerSku: 'SKU-RED', price: 100, currency: 'NGN' },
    { sellerSku: 'SKU-BLUE', price: 120, currency: 'NGN' },
  ],
};
const retainedReservation = {
  merchantId: 'merchant-17',
  productId: 'product-21',
  shopId: 'shop-35',
  marketplaceKey: 'oauth:shop-35',
  exportVariations: [
    { sellerSku: 'SKU-RED', price: 100, currency: 'NGN' },
    { sellerSku: 'SKU-BLUE', price: 120, currency: 'NGN' },
  ],
};

describe('submitJumiaExportFeed', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(verifyJumiaExportMarketplaceScope).mockResolvedValue({
      ok: true,
    });
  });

  it('releases only the original scoped SKU reservation when retained creation was not sent', async () => {
    vi.mocked(createProduct).mockRejectedValue(
      new JumiaRetainedTransportError({
        phase: 'not-sent',
        reason: 'admission',
      })
    );
    vi.mocked(releaseJumiaExportReservation).mockResolvedValue(true);

    const result = await submitJumiaExportFeed(retainedExport);

    expect(result).toEqual({
      ok: false,
      status: 503,
      body: {
        error: 'Jumia product submission was not sent. Try again later.',
        code: 'jumia_export_not_sent',
      },
    });
    expect(releaseJumiaExportReservation).toHaveBeenCalledExactlyOnceWith(
      retainedExport.supabase,
      retainedReservation
    );
    expect(createProduct).toHaveBeenCalledTimes(1);
    expect(markAmbiguousJumiaExport).not.toHaveBeenCalled();
    expect(finalizeJumiaExportReservation).not.toHaveBeenCalled();
  });

  it.each([
    false,
    new Error('synthetic-private-database-message'),
  ])('reports unsent creation but does not invite a retry when cleanup fails (%s)', async (failure) => {
    vi.mocked(createProduct).mockRejectedValue(
      new JumiaRetainedTransportError({ phase: 'not-sent', reason: 'binding' })
    );
    if (failure instanceof Error) {
      vi.mocked(releaseJumiaExportReservation).mockRejectedValue(failure);
    } else {
      vi.mocked(releaseJumiaExportReservation).mockResolvedValue(failure);
    }

    const result = await submitJumiaExportFeed(retainedExport);

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: {
        error:
          'Jumia product submission was not sent, but its reservation cleanup could not be confirmed. Contact support before retrying.',
        code: 'jumia_export_not_sent_reservation_unconfirmed',
      },
    });
    expect(releaseJumiaExportReservation).toHaveBeenCalledExactlyOnceWith(
      retainedExport.supabase,
      retainedReservation
    );
    expect(createProduct).toHaveBeenCalledTimes(1);
    expect(markAmbiguousJumiaExport).not.toHaveBeenCalled();
    expect(finalizeJumiaExportReservation).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledExactlyOnceWith({
      message:
        'Failed to release Jumia export reservation after unsent submission',
      merchant_id: 'merchant-17',
      product_id: 'product-21',
    });
  });

  it.each([
    [
      new JumiaRetainedTransportError(
        { phase: 'attempted', reason: 'upstream' },
        401
      ),
      502,
    ],
    [new JumiaApiError(503, 'Retained Jumia request not-sent: admission'), 503],
    [Object.assign(new Error('not-sent'), { phase: 'not-sent' }), 502],
    [new JumiaApiError(408, 'upstream timeout'), 408],
    [new JumiaApiError(502, 'upstream response lost'), 502],
    [new TypeError('fetch failed: connection reset'), 502],
  ] as const)('keeps the scoped reservation if dispatch is not disproved (%s)', async (error, status) => {
    vi.mocked(createProduct).mockRejectedValue(error);
    vi.mocked(markAmbiguousJumiaExport).mockResolvedValue(true);

    const result = await submitJumiaExportFeed(retainedExport);

    expect(result).toEqual({
      ok: false,
      status,
      body: {
        error:
          'Jumia product submission outcome is unknown. Retry is blocked while Baci reconciles the reserved SKU to avoid a duplicate listing.',
      },
    });
    expect(markAmbiguousJumiaExport).toHaveBeenCalledExactlyOnceWith(
      retainedExport.supabase,
      retainedReservation
    );
    expect(createProduct).toHaveBeenCalledTimes(1);
    expect(releaseJumiaExportReservation).not.toHaveBeenCalled();
    expect(finalizeJumiaExportReservation).not.toHaveBeenCalled();
  });

  it('returns the marketplace gate failure without submitting a feed', async () => {
    vi.mocked(verifyJumiaExportMarketplaceScope).mockResolvedValue({
      ok: false,
      status: 400,
      body: { error: 'unscoped marketplace' },
    });

    const result = await submitJumiaExportFeed({
      jumia: {} as never,
      supabase: {} as never,
      merchantId: 'merchant-1',
      productId: 'product-1',
      shopId: 'shop-1',
      marketplaceKey: 'oauth',
      exportName: 'Phone',
      brand: { code: 1, name: 'Generic' },
      category: { code: 2 },
      exportVariations: [{ sellerSku: 'SKU-1', price: 100, currency: 'NGN' }],
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: 'unscoped marketplace' },
    });
    expect(verifyJumiaExportMarketplaceScope).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        shopId: 'shop-1',
        marketplaceKey: 'oauth',
      })
    );
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('releases the reservation after a definitive Jumia rejection', async () => {
    vi.mocked(createProduct).mockRejectedValue(
      new JumiaApiError(
        400,
        '{"listing":"private","message":"invalid product"}'
      )
    );
    vi.mocked(releaseJumiaExportReservation).mockResolvedValue(true);

    const result = await submitJumiaExportFeed({
      jumia: {} as never,
      supabase: {} as never,
      merchantId: 'merchant-1',
      productId: 'product-1',
      shopId: 'shop-1',
      marketplaceKey: 'default',
      exportName: 'Phone',
      brand: { code: 1, name: 'Generic' },
      category: { code: 2 },
      exportVariations: [{ sellerSku: 'SKU-1', price: 100, currency: 'NGN' }],
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: {
        error:
          'Jumia product export was rejected by the marketplace. Review the product details and try again.',
      },
    });
    expect(releaseJumiaExportReservation).toHaveBeenCalled();
    expect(finalizeJumiaExportReservation).not.toHaveBeenCalled();

    expect(logger.error).toHaveBeenCalledWith({
      message: 'Jumia createProduct feed failed',
      status: 400,
    });
    expect(logger.error).not.toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('private') })
    );
  });
});
