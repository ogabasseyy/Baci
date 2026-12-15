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
    await importOriginal<typeof import('@/lib/insurance/config')>();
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
    },
  };
});

import { purchaseOrderInsurance } from './insurance';
import {
  mockDeviceDetails,
  mockMyCoverGadgetPolicy,
  mockOrderWithInsurance,
  mockOrderWithoutInsurance,
  stubImageFetch,
  VALID_ORDER_ID,
  wireOrderSupabaseMock,
} from './insurance.test-support';

describe('purchaseOrderInsurance', () => {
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

  describe('v2 field names sent to MyCover API', () => {
    it('passes "value" instead of "device_value"', async () => {
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({ value: mockDeviceDetails.deviceValue }),
        expect.objectContaining({
          idempotencyKey: expect.stringContaining('baci-merch-'),
        })
      );
      const args = mockPurchaseGadgetInsurance.mock.calls[0][0];
      expect(args).not.toHaveProperty('device_value');
    });

    it('uses the server order-item price as the insured value, ignoring client deviceValue', async () => {
      await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        deviceValue: 9_999_999,
      });
      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({ value: 500000 }),
        expect.any(Object)
      );
    });

    it('passes "serial_number" instead of "device_serial_number"', async () => {
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          serial_number: mockDeviceDetails.serialNumber,
        }),
        expect.any(Object)
      );
      const args = mockPurchaseGadgetInsurance.mock.calls[0][0];
      expect(args).not.toHaveProperty('device_serial_number');
    });

    it('passes "device_purchase_date" instead of "date_of_purchase"', async () => {
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          device_purchase_date: mockDeviceDetails.purchaseDate,
        }),
        expect.any(Object)
      );
      const args = mockPurchaseGadgetInsurance.mock.calls[0][0];
      expect(args).not.toHaveProperty('date_of_purchase');
    });

    it('uploads allowlisted image_url via uploadFile and passes upload_id', async () => {
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(mockUploadFile).toHaveBeenCalledTimes(1);
      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          image_url: 'upload-123',
          imei: mockDeviceDetails.imei,
          bought_for_self: true,
        }),
        expect.any(Object)
      );
      const args = mockPurchaseGadgetInsurance.mock.calls[0][0];
      expect(args).not.toHaveProperty('device_about_image_url');
    });

    it('rejects non-allowlisted image URLs (SSRF guard)', async () => {
      const result = await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        devicePhotos: { about: 'http://169.254.169.254/latest/meta-data/' },
      });
      expect(mockPurchaseGadgetInsurance).not.toHaveBeenCalled();
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: false,
            error: expect.stringContaining('not allowlisted'),
          }),
        ])
      );
    });

    it('uses the first name as MyCover last_name fallback for single-word customer names', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, {
        ...mockOrderWithInsurance,
        customer_name: 'Emeka',
      });

      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);

      expect(mockPurchaseGadgetInsurance).toHaveBeenCalledWith(
        expect.objectContaining({
          first_name: 'Emeka',
          last_name: 'Emeka',
        }),
        expect.any(Object)
      );
    });
  });

  describe('Error Handling', () => {
    it('throws when MyCover client is not configured', async () => {
      mockCreateMyCoverClient.mockReturnValue(null);
      await expect(
        purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails)
      ).rejects.toThrow(/MyCover/);
    });

    it('throws when order is not found', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, null);
      await expect(
        purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails)
      ).rejects.toThrow(/Order not found/);
    });

    it('returns failure when no items have assurance', async () => {
      wireOrderSupabaseMock(mockServerSupabase.from, mockOrderWithoutInsurance);
      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );
      expect(result).toEqual(expect.objectContaining({ success: false }));
    });
  });
});
