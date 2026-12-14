import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---- Mocks ----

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
  auth: { getUser: vi.fn() },
};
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

// Import after mocks
import { purchaseOrderInsurance } from './insurance';

// ---- Test Data ----

const VALID_ORDER_ID = 'order-123';
const VALID_MERCHANT_ID = 'merchant-456';

const mockDeviceDetails = {
  imei: '123456789012345',
  serialNumber: 'SN-ABC-123',
  deviceColor: 'Black',
  deviceModel: 'iPhone 15 Pro',
  deviceMake: 'Apple',
  deviceType: 'Phone' as const,
  deviceValue: 500000,
  purchaseDate: '2024-06-15',
  devicePhotos: {
    about: 'https://cdn.ogabassey.com/device-photo.jpg',
  },
  gender: 'Male' as const,
  dateOfBirth: '1990-01-15',
};

const mockOrderWithInsurance = {
  id: VALID_ORDER_ID,
  merchant_id: VALID_MERCHANT_ID,
  customer_name: 'John Doe',
  customer_email: 'john@example.com',
  customer_phone: '+2348012345678',
  shipping_address: {
    address: '123 Main St',
    city: 'Lagos',
    state: 'Lagos',
  },
  order_items: [
    {
      id: 'item-1',
      name: 'iPhone 15 Pro',
      price: 500000,
      quantity: 1,
      has_assurance: true,
      assurance_fee: 5000,
    },
    {
      id: 'item-2',
      name: 'MacBook Pro',
      price: 1200000,
      quantity: 1,
      has_assurance: true,
      assurance_fee: 12000,
    },
  ],
};

const mockOrderWithoutInsurance = {
  ...mockOrderWithInsurance,
  order_items: [
    {
      id: 'item-1',
      name: 'iPhone 15 Pro',
      price: 500000,
      quantity: 1,
      has_assurance: false,
      assurance_fee: 0,
    },
  ],
};

// v2 MyCover response shape -- uses `amount` (string) instead of `genius_price` (number)
const mockMyCoverGadgetPolicy = {
  id: 'policy-gadget-001',
  policy_number: 'POL-GADGET-2024-001',
  purchase_id: 'purchase-gadget-abc',
  start_date: '2024-01-01',
  expiration_date: '2024-12-31',
  amount: '25000.0000',
  status: 'active',
  customer_id: 'cust-123',
  distributor_id: 'dist-456',
  certificate_url: 'https://mycover.ai/certificates/POL-GADGET-2024-001.pdf',
  product_id: 'mycover-gadget-product-id',
  provider_name: 'Sovereign Trust Insurance Plc',
};

// ---- Supabase mock helper ----

function orderSupabaseMock(
  orderData: unknown,
  insertSpy?: ReturnType<typeof vi.fn>,
  options?: {
    legacyPolicies?: unknown[];
    conflictRows?: unknown[];
    updateSpy?: (patch: unknown) => void;
  }
) {
  mockServerSupabase.from.mockImplementation((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({
          eq: () => ({
            single: () =>
              Promise.resolve({
                data: orderData,
                error: orderData ? null : { message: 'Not found' },
              }),
          }),
        }),
      };
    }
    if (table === 'order_insurance_policies') {
      const selectState = { isLegacy: false };
      const selectChain = {
        eq: () => selectChain,
        is: (_col: string, val: unknown) => {
          if (val === null) selectState.isLegacy = true;
          return selectChain;
        },
        in: () => selectChain,
        limit: () =>
          Promise.resolve({
            data: selectState.isLegacy
              ? (options?.legacyPolicies ?? [])
              : (options?.conflictRows ?? []),
            error: null,
          }),
      };
      const eqStatus = vi.fn().mockResolvedValue({ error: null });
      const updateChain = {
        eq: (col: string) => (col === 'status' ? eqStatus() : updateChain),
        in: () => ({
          select: vi
            .fn()
            .mockResolvedValue({ data: [{ id: 'pol-1' }], error: null }),
        }),
      };
      return {
        select: () => selectChain,
        insert:
          insertSpy ?? vi.fn().mockResolvedValue({ data: {}, error: null }),
        update: (patch: unknown) => {
          options?.updateSpy?.(patch);
          return updateChain;
        },
      };
    }
    return {};
  });
}

// ---- purchaseOrderInsurance (v2 gadget insurance) ----

describe('purchaseOrderInsurance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    orderSupabaseMock(mockOrderWithInsurance);
    mockUploadFile.mockResolvedValue({ upload_id: 'upload-123' });
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'image/jpeg' }),
      arrayBuffer: async () =>
        new Uint8Array([
          0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
          0x01,
        ]).buffer,
    } as Response);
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
      // The first insured order item's price is 500,000 — a tampered client
      // deviceValue must not change the insured/coverage amount.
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
      orderSupabaseMock({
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

  describe('multi-unit / multi-item handling', () => {
    it('insures the merchant-selected item (deviceDetails.itemId), not the DB-first row', async () => {
      orderSupabaseMock(mockOrderWithInsurance);

      const result = await purchaseOrderInsurance(VALID_ORDER_ID, {
        ...mockDeviceDetails,
        itemId: 'item-2',
      });

      // item-2 (MacBook, 1,200,000) is insured even though item-1 is listed
      // first; item-1 is the one flagged as an uninsured extra.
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
      orderSupabaseMock(mockOrderWithInsurance);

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
      orderSupabaseMock({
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

      // One policy is created; the second paid-for unit is surfaced as a failure
      // (we only have one device's details), not silently dropped.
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
      orderSupabaseMock(mockOrderWithInsurance, spy);
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ policy_type: 'gadget' })
      );
    });

    it('persists certificate_url from MyCover response', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      orderSupabaseMock(mockOrderWithInsurance, spy);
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
      orderSupabaseMock(mockOrderWithInsurance, spy);
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          provider_name: 'Sovereign Trust Insurance Plc',
        })
      );
    });

    it('persists mycover_product_id', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      orderSupabaseMock(mockOrderWithInsurance, spy);
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ mycover_product_id: expect.any(String) })
      );
    });

    it('persists premium_amount from response amount string, not assurance_fee', async () => {
      const spy = vi.fn().mockResolvedValue({ data: {}, error: null });
      orderSupabaseMock(mockOrderWithInsurance, spy);
      await purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails);
      // v2: "25000.0000" -> 25000, NOT item.assurance_fee (5000)
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ premium_amount: 25000 })
      );
    });

    it('persists a processing policy row when MyCover initiation remains pending after polling', async () => {
      const { MyCoverError } = await import('@/lib/mycover');
      const referenceId = `baci-merch-${VALID_ORDER_ID}-item-1`;
      mockPurchaseGadgetInsurance.mockRejectedValueOnce(
        new MyCoverError('MyCover policy issuance is still processing', 202, {
          pending: true,
          requestId: 'req-pend-1',
          referenceId,
        })
      );
      const insertSpy = vi.fn().mockResolvedValue({ data: {}, error: null });
      orderSupabaseMock(mockOrderWithInsurance, insertSpy);

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(insertSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'processing',
          mycover_policy_id: null,
          mycover_request_id: 'req-pend-1',
          mycover_reference_id: referenceId,
          source: 'merchant_confirm',
        })
      );
      expect(result.results).toEqual(
        expect.arrayContaining([
          {
            success: true,
            status: 'processing',
            requestId: 'req-pend-1',
            itemId: 'item-1',
          },
        ])
      );
    });

    it('blocks merchant purchase before calling MyCover when the customer already activated the item', async () => {
      const spy = vi.fn().mockResolvedValue({
        data: null,
        error: { code: '23505', message: 'duplicate' },
      });
      orderSupabaseMock(mockOrderWithInsurance, spy, {
        conflictRows: [
          {
            status: 'active',
            mycover_policy_number: 'MC-CUST-1',
            mycover_request_id: null,
          },
        ],
      });

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(mockPurchaseGadgetInsurance).not.toHaveBeenCalled();
      expect(mockUploadFile).not.toHaveBeenCalled();
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: false,
            itemId: 'item-1',
            policyNumber: 'MC-CUST-1',
            error: 'Insurance is already active for this item.',
          }),
        ])
      );
    });

    it('resumes an existing merchant processing attempt via requestId without repurchasing at MyCover', async () => {
      const spy = vi.fn().mockResolvedValue({
        data: null,
        error: { code: '23505', message: 'duplicate' },
      });
      orderSupabaseMock(mockOrderWithInsurance, spy, {
        conflictRows: [
          {
            source: 'merchant_confirm',
            status: 'processing',
            mycover_policy_id: null,
            mycover_policy_number: null,
            mycover_request_id: 'req-existing-9',
            mycover_reference_id: `baci-merch-${VALID_ORDER_ID}-item-1`,
          },
        ],
      });
      mockGetRequestStatus.mockResolvedValueOnce({
        status: 'completed',
        policy: mockMyCoverGadgetPolicy,
      });

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(mockPurchaseGadgetInsurance).not.toHaveBeenCalled();
      expect(mockUploadFile).not.toHaveBeenCalled();
      expect(mockGetRequestStatus).toHaveBeenCalledWith('req-existing-9');
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: true,
            itemId: 'item-1',
            policyNumber: 'POL-GADGET-2024-001',
          }),
        ])
      );
    });

    it('marks the pre-claimed processing slot as failed on explicit 4xx MyCover rejection or pre-initiation failure', async () => {
      const { MyCoverError } = await import('@/lib/mycover');
      const updateSpy400 = vi.fn();
      orderSupabaseMock(mockOrderWithInsurance, undefined, {
        updateSpy: updateSpy400,
      });
      mockPurchaseGadgetInsurance.mockRejectedValueOnce(
        new MyCoverError('Invalid serial number', 400)
      );

      const res400 = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(updateSpy400).toHaveBeenCalledWith({
        status: 'failed',
        activation_failure_reason: 'Invalid serial number',
      });
      expect(res400.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: false,
            itemId: 'item-1',
            error: 'Invalid serial number',
          }),
        ])
      );
    });

    it('preserves the processing slot without marking failed on ambiguous network or 5xx initiation failures', async () => {
      const { MyCoverError } = await import('@/lib/mycover');
      const updateSpy = vi.fn();
      orderSupabaseMock(mockOrderWithInsurance, undefined, { updateSpy });
      mockPurchaseGadgetInsurance.mockRejectedValueOnce(
        new MyCoverError('Gateway timeout', 504)
      );

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      expect(updateSpy).not.toHaveBeenCalled();
      expect(result.results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            success: false,
            status: 'processing',
            itemId: 'item-1',
            error: 'Gateway timeout',
          }),
        ])
      );
    });

    it('reports failure (not success) when the local policy insert fails', async () => {
      const spy = vi
        .fn()
        .mockResolvedValueOnce({ data: {}, error: null })
        .mockResolvedValue({ data: null, error: { message: 'insert failed' } });
      orderSupabaseMock(mockOrderWithInsurance, spy);

      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );

      // The policy was purchased at MyCover but not persisted locally, so it
      // must surface as a failure needing reconciliation — never as an active
      // policy the merchant can rely on.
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
  });

  describe('Error Handling', () => {
    it('throws when MyCover client is not configured', async () => {
      mockCreateMyCoverClient.mockReturnValue(null);
      await expect(
        purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails)
      ).rejects.toThrow(/MyCover/);
    });

    it('throws when order is not found', async () => {
      orderSupabaseMock(null);
      await expect(
        purchaseOrderInsurance(VALID_ORDER_ID, mockDeviceDetails)
      ).rejects.toThrow(/Order not found/);
    });

    it('returns failure when no items have assurance', async () => {
      orderSupabaseMock(mockOrderWithoutInsurance);
      const result = await purchaseOrderInsurance(
        VALID_ORDER_ID,
        mockDeviceDetails
      );
      expect(result).toEqual(expect.objectContaining({ success: false }));
    });
  });
});
