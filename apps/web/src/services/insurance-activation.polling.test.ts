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

describe('activateOrderInsuranceForCustomer polling & ambiguous states', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUploadFile.mockResolvedValue({ upload_id: 'up_device_1' });
    mockCreateMyCoverClient.mockReturnValue({
      uploadFile: mockUploadFile,
      initiateGadgetPurchase: mockInitiateGadgetPurchase,
      getRequestStatus: mockGetRequestStatus,
    });
  });

  it('throws FINALIZE_FAILED instead of stranding mycover_request_id when processing finalization fails', async () => {
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
    });

    (
      supabase as unknown as {
        rpc: ReturnType<typeof vi.fn>;
      }
    ).rpc = vi.fn(async (fnName: string) => {
      if (fnName === 'verify_insurance_activation_proof_ready') {
        return { data: true, error: null };
      }
      if (fnName === 'claim_customer_insurance_activation') {
        return {
          data: {
            already_exists: false,
            policy_id: POLICY_ID,
            status: 'processing',
            mycover_reference_id: `baci-act-${ORDER_ID}-${ITEM_ID}`,
            mycover_request_id: null,
            inspection_link: null,
            claim_link: null,
          },
          error: null,
        };
      }
      return { data: null, error: { message: 'proof rejected' } };
    });

    mockInitiateGadgetPurchase.mockResolvedValue({
      request_id: 'req_strand_check',
      status: 'processing',
    });

    await expect(
      activateOrderInsuranceForCustomer({
        supabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Male',
          dateOfBirth: '1995-05-10',
        },
        uploadedPhoto: makeUploadedPhoto(),
        pollIntervalsMs: [0],
      })
    ).rejects.toMatchObject({ code: 'FINALIZE_FAILED' });
  });

  it('preserves processing state and reference when initiateGadgetPurchase fails with a 5xx/ambiguous error', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
    });

    const { MyCoverError } = await import('@/lib/mycover');
    mockInitiateGadgetPurchase.mockRejectedValueOnce(
      new MyCoverError('Upstream timeout', 502)
    );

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

    expect(res).toMatchObject({
      policyId: POLICY_ID,
      status: 'processing',
      alreadyExisted: false,
    });
    expect(rpcMock).not.toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({ p_status: 'failed' })
    );
  });

  it('preserves processing reservation when initiateGadgetPurchase returns ambiguous 408 or 429', async () => {
    const { MyCoverError } = await import('@/lib/mycover');

    for (const status of [408, 429]) {
      const { supabase, rpcMock } = createSupabaseMock({
        order: deliveredOrder,
        product: iphoneProduct,
      });
      mockInitiateGadgetPurchase.mockRejectedValueOnce(
        new MyCoverError(`Transient ${status}`, status)
      );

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

      expect(res).toMatchObject({
        policyId: POLICY_ID,
        status: 'processing',
        alreadyExisted: false,
      });
      expect(rpcMock).not.toHaveBeenCalledWith(
        'finalize_customer_insurance_activation',
        expect.objectContaining({ p_status: 'failed' })
      );
    }
  });

  it('preserves processing state when getRequestStatus fails with a 4xx after initiation returns request_id', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
    });

    const { MyCoverError } = await import('@/lib/mycover');
    mockInitiateGadgetPurchase.mockResolvedValueOnce({
      request_id: 'req-429-test',
      status: 'pending',
    });
    mockGetRequestStatus.mockRejectedValueOnce(
      new MyCoverError('Too many requests', 429)
    );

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

    expect(res).toMatchObject({
      policyId: POLICY_ID,
      status: 'processing',
      alreadyExisted: false,
    });
    expect(rpcMock).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: POLICY_ID,
        p_status: 'processing',
        p_mycover_request_id: 'req-429-test',
      })
    );
    expect(rpcMock).not.toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({ p_status: 'failed' })
    );
  });
});
