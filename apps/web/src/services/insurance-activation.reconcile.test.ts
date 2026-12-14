// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activateOrderInsuranceForCustomer } from './insurance-activation';
import {
  createSupabaseMock,
  deliveredOrder,
  ITEM_ID,
  iphoneProduct,
  makeUploadedPhoto,
  ORDER_ID,
  POLICY_ID,
} from './insurance-activation.test-support';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/lib/insurance/config', () => ({
  getInsuranceActivationFinalizeHmacSecret: () => 'test-service-secret',
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

vi.mock('@/lib/phone', () => ({
  formatPhoneForMyCover: vi.fn((phone: string) => phone),
}));

const mockUploadFile = vi.fn();
const mockInitiateGadgetPurchase = vi.fn();
const mockGetRequestStatus = vi.fn();
const mockCreateMyCoverClient = vi.fn();

vi.mock('@/lib/mycover', () => {
  class MockMyCoverError extends Error {
    status: number;
    details: unknown;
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
    normalizeMyCoverDeviceColor: (c?: string | null) => c?.trim() || 'Black',
    MYCOVER_PRODUCTS: {
      'eec0711c-1e4a-453b-a26c-2726e0a1a7cc': {
        name: 'Gadget Cover V2',
        providerName: 'Sovereign Trust Insurance Plc',
        minAmount: 100_000,
        rate: 0.05,
        category: 'gadget',
      },
      '5776bfc5-a387-4980-8ca4-708c0f083314': {
        name: 'Laptop Insurance (Basic)',
        providerName: 'Sovereign Trust Insurance Plc',
        minAmount: 10_000,
        rate: 0.05,
        category: 'laptop',
      },
    },
  };
});

describe('activateOrderInsuranceForCustomer reconciliation & references', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUploadFile.mockResolvedValue({ upload_id: 'up_device_1' });
    mockCreateMyCoverClient.mockReturnValue({
      uploadFile: mockUploadFile,
      initiateGadgetPurchase: mockInitiateGadgetPurchase,
      getRequestStatus: mockGetRequestStatus,
    });
  });

  it('returns existing active policy immediately without re-calling MyCover', async () => {
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      claimResult: {
        already_exists: true,
        policy_id: POLICY_ID,
        status: 'active',
        mycover_reference_id: 'ref-1',
        mycover_request_id: 'req-1',
        inspection_link: 'https://inspect.mycover.ai/1',
        claim_link: null,
      },
    });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1995-05-10',
      },
      uploadedPhoto: makeUploadedPhoto(),
    });

    expect(mockInitiateGadgetPurchase).not.toHaveBeenCalled();
    expect(res.alreadyExisted).toBe(true);
    expect(res.status).toBe('active');
  });

  it('uses retry mycover_reference_id returned by claim RPC on retry after failed attempt', async () => {
    const retryRef = `baci-act-${ORDER_ID}-${ITEM_ID}-r1`;
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
      claimResult: {
        already_exists: false,
        policy_id: POLICY_ID,
        status: 'processing',
        mycover_reference_id: retryRef,
        mycover_request_id: null,
        inspection_link: null,
        claim_link: null,
      },
    });

    mockInitiateGadgetPurchase.mockResolvedValue({
      request_id: 'req_retry_1',
      status: 'processing',
    });
    mockGetRequestStatus.mockResolvedValue({ status: 'processing' });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1995-05-10',
      },
      uploadedPhoto: makeUploadedPhoto(),
      pollIntervalsMs: [0],
    });

    expect(mockInitiateGadgetPurchase).toHaveBeenCalledWith(
      expect.any(Object),
      retryRef
    );
    expect(res.status).toBe('processing');
  });

  it('finalizes immediately when initiateGadgetPurchase returns a top-level policy without nested policy or request_id', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
    });

    mockInitiateGadgetPurchase.mockResolvedValue({
      id: 'mc_direct_1',
      policy_number: 'MCA-DIRECT-1',
      purchase_id: 'pur_direct_1',
      customer_id: 'cust_direct_1',
      amount: '90000',
      start_date: '2026-12-08',
      expiration_date: '2027-12-08',
      certificate_url: 'https://mycover.ai/direct-cert.pdf',
    });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1995-05-10',
      },
      uploadedPhoto: makeUploadedPhoto(),
    });

    expect(mockGetRequestStatus).not.toHaveBeenCalled();
    expect(rpcMock).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: POLICY_ID,
        p_status: 'active',
        p_mycover_policy_id: 'mc_direct_1',
        p_mycover_policy_number: 'MCA-DIRECT-1',
      })
    );
    expect(res.status).toBe('active');
    expect(res.policyNumber).toBe('MCA-POL-001');
  });

  it('persists provider-generated reference_id separately from local idempotency reference', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
    });

    mockInitiateGadgetPurchase.mockResolvedValueOnce({
      reference_id: 'mc-provider-ref-only',
      status: 'processing',
    });
    mockGetRequestStatus.mockResolvedValueOnce({
      status: 'processing',
    });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1995-05-10',
      },
      uploadedPhoto: makeUploadedPhoto(),
      pollIntervalsMs: [0],
    });

    expect(res.status).toBe('processing');
    expect(rpcMock).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: POLICY_ID,
        p_status: 'processing',
        p_reference_id: `baci-act-${ORDER_ID}-${ITEM_ID}`,
        p_mycover_request_id: 'mc-provider-ref-only',
        p_mycover_provider_reference_id: 'mc-provider-ref-only',
      })
    );
  });
});
