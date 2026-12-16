import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => Promise.resolve({})),
}));

vi.mock('@/lib/phone', () => ({
  formatPhoneForMyCover: vi.fn((phone: string) => phone),
}));

const mockServerSupabase = {
  from: vi.fn(),
  rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
  auth: { getUser: vi.fn() },
};
vi.mock('@/lib/insurance/config', async (importOriginal) => {
  const actual =
    (await importOriginal()) as typeof import('@/lib/insurance/config');
  return {
    ...actual,
    getInsuranceActivationFinalizeHmacSecret: () => 'test-service-secret',
  };
});
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => mockServerSupabase),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockServerSupabase),
}));

const mockPurchaseGadgetInsurance = vi.fn();
const mockGetRequestStatus = vi.fn();
const mockUploadFile = vi.fn();
const mockCreateMyCoverClient = vi.fn();

vi.mock('@/lib/mycover', () => {
  class MockMyCoverError extends Error {
    status: number;
    details?: unknown;
    constructor(message: string, status: number, details?: unknown) {
      super(message);
      this.name = 'MyCoverError';
      this.status = status;
      this.details = details;
    }
  }
  return {
    createMyCoverClient: () => mockCreateMyCoverClient(),
    MyCoverError: MockMyCoverError,
    normalizeMyCoverDeviceColor: (color?: string | null) => color || 'Black',
    MYCOVER_PRODUCTS: {
      'eec0711c-1e4a-453b-a26c-2726e0a1a7cc': {
        providerName: 'Sovereign Trust Insurance Plc',
        category: 'gadget',
      },
      '5776bfc5-a387-4980-8ca4-708c0f083314': {
        providerName: 'Sovereign Trust Insurance Plc',
        category: 'laptop',
      },
      '4ee0455d-2ffb-4b3b-8849-935d6269d9ad': {
        providerName: 'Sovereign Trust Insurance Plc',
        category: 'gadget',
      },
    },
  };
});

import { purchaseOrderInsurance } from './insurance';
import {
  mockDeviceDetails,
  mockMyCoverGadgetPolicy,
  mockOrderWithInsurance,
  stubImageFetch,
  VALID_ORDER_ID,
  wireOrderSupabaseMock,
} from './insurance.test-support';

describe('purchaseOrderInsurance multi-item & persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wireOrderSupabaseMock(mockServerSupabase.from, mockOrderWithInsurance);
    mockUploadFile.mockResolvedValue({ upload_id: 'upload-123' });
    stubImageFetch();
    mockCreateMyCoverClient.mockReturnValue({
      getRequestStatus: mockGetRequestStatus,
      purchaseGadgetInsurance: mockPurchaseGadgetInsurance,
      uploadFile: mockUploadFile,
    });
    mockPurchaseGadgetInsurance.mockResolvedValue(mockMyCoverGadgetPolicy);
  });

  describe('multi-unit / multi-item handling', () => {
    it('insures the merchant-selected item (deviceDetails.itemId), not the DB-first row', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, mockOrderWithInsurance);

      const result = await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        itemId: 'item-2',
      });

      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({ value: 1200000 }),
        expect.objectContaining({
          idempotencyKey: `baci-merch-${VALID_ORDER_ID}-item-2`,
        })
      );
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ success: true, itemId: 'item-2' }),
          expect.objectContaining({ success: false, itemId: 'item-1' }),
        ])
      );
    });

    it('fails closed (no policy) when the selected itemId is not an assured item', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, mockOrderWithInsurance);

      const result = await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        itemId: 'does-not-exist',
      });

      expect(mockPurchaseGadgetInsurance).not.toHaveBeenCalled();
      expect(result.results).toEqual([
        expect.objectContaining({
          success: false,
          itemId: 'does-not-exist',
        }),
      ]);
    });

    it('flags uninsured extra units when an assured line has quantity > 1', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, {
        ...mockOrderWithInsurance,
        order_items: [
          {
            id: 'item-qty',
            name: 'iPhone 16',
            price: 500000,
            quantity: 2,
            has_assurance: true,
          },
        ],
      });

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ success: true }),
          expect.objectContaining({
            success: false,
            error: expect.stringContaining('additional unit'),
          }),
        ])
      );
    });
  });

  describe('v2 DB persistence', () => {
    it('persists policy_type as "gadget"', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ policy_type: 'gadget' })
      );
    });

    it('persists certificate_url from MyCover response', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          certificate_url:
            'https://mycover.ai/certificates/POL-GADGET-2024-001.pdf',
        })
      );
    });

    it('persists provider_name from static config', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          provider_name: 'Sovereign Trust Insurance Plc',
        })
      );
    });

    it('persists mycover_product_id', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ mycover_product_id: expect.any(String) })
      );
    });

    it('persists premium_amount from response amount string, not assurance_fee', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ premium_amount: 25000 })
      );
    });

    it('reports failure (not success) when the local policy insert fails', async () => {
      const spy = vi
        .fn()
        .mockResolvedValueOnce({ data: {}, error: null })
        .mockResolvedValue({ data: null, error: { message: 'insert failed' } });
      wireOrderSupabaseMock(
        mockServerSupabase.from,
        mockOrderWithInsurance,
        spy
      );

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: false,
            error: expect.stringContaining('could not be saved locally'),
          }),
        ])
      );
      expect(result.results).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ success: true })])
      );
    });

    it('purchases matching fixed-tier Sovereign Trust product and caps coverage_amount when assurance_plan_id is set', async () => {
      const fixedPlanOrder = {
        ...mockOrderWithInsurance,
        order_items: [
          {
            ...mockOrderWithInsurance.order_items[0],
            id: 'item-fixed-1',
            name: 'iPhone 16 Pro Max',
            price: 1_800_000,
            assurance_plan_id: 'primeprotect_plus',
            assurance_fee: 30_000,
            quantity: 1,
            has_assurance: true,
          },
        ],
      };
      const spy = vi.fn().mockResolvedValue({ data: null, error: null });
      wireOrderSupabaseMock(mockServerSupabase.from, fixedPlanOrder, spy);

      await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        itemId: 'item-fixed-1',
      });

      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          product_id: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
          value: 1_800_000,
        }),
        expect.any(Object)
      );
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          coverage_amount: 400_000,
          mycover_product_id: '4ee0455d-2ffb-4b3b-8849-935d6269d9ad',
        })
      );
    });

    it('preserves full-value Gadget Cover V2 for legacy negotiated orders without assurance_plan_id', async () => {
      const legacyOrder = {
        ...mockOrderWithInsurance,
        order_items: [
          {
            ...mockOrderWithInsurance.order_items[0],
            id: 'item-legacy-1',
            name: 'iPhone 15',
            price: 610_000,
            assurance_plan_id: null,
            assurance_fee: 30_000,
            quantity: 1,
            has_assurance: true,
          },
        ],
      };
      const spy = vi.fn().mockResolvedValue({ data: null, error: null });
      wireOrderSupabaseMock(mockServerSupabase.from, legacyOrder, spy);

      await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        itemId: 'item-legacy-1',
      });

      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
          value: 610_000,
        }),
        expect.any(Object)
      );
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          coverage_amount: 610_000,
        })
      );
    });
  });
});
