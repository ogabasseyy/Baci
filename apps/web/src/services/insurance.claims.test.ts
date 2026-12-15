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
  rpc: vi.fn(),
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
  stubImageFetch,
  VALID_ORDER_ID,
  wireOrderSupabaseMock,
} from './insurance.test-support';

describe('purchaseOrderInsurance claim & recovery states', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockServerSupabase.rpc.mockResolvedValue({ data: true, error: null });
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
    wireOrderSupabaseMock(
      mockServerSupabase.from,
      mockOrderWithInsurance,
      insertSpy
    );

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
    wireOrderSupabaseMock(
      mockServerSupabase.from,
      mockOrderWithInsurance,
      spy,
      {
        conflictRows: [
          {
            status: 'active',
            mycover_policy_number: 'MC-CUST-1',
            mycover_request_id: null,
          },
        ],
      }
    );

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
    wireOrderSupabaseMock(
      mockServerSupabase.from,
      mockOrderWithInsurance,
      spy,
      {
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
      }
    );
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

  it('marks the pre-claimed processing slot as failed via attested RPC on explicit 4xx MyCover rejection', async () => {
    const { MyCoverError } = await import('@/lib/mycover');
    mockPurchaseGadgetInsurance.mockRejectedValueOnce(
      new MyCoverError('Invalid serial number', 400)
    );

    const res400 = await purchaseOrderInsurance(
      VALID_ORDER_ID,
      mockDeviceDetails
    );

    expect(mockServerSupabase.rpc).toHaveBeenCalledWith(
      'fail_merchant_insurance_claim',
      expect.objectContaining({
        p_merchant_id: 'merchant-456',
        p_order_id: VALID_ORDER_ID,
        p_reference_id: `baci-merch-${VALID_ORDER_ID}-item-1`,
        p_failure_reason: 'Invalid serial number',
        p_server_proof: expect.objectContaining({
          version: 'insurance-activation-finalize:v1',
          signature: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      })
    );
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
    mockPurchaseGadgetInsurance.mockRejectedValueOnce(
      new MyCoverError('Gateway timeout', 504)
    );

    const result = await purchaseOrderInsurance(
      VALID_ORDER_ID,
      mockDeviceDetails
    );

    expect(mockServerSupabase.rpc).not.toHaveBeenCalled();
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
});
