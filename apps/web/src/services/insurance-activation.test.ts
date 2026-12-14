// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activateOrderInsuranceForCustomer,
  InsuranceActivationError,
} from './insurance-activation';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('@/env', () => ({
  getSupabaseServiceRoleKey: () => 'test-service-secret',
}));

vi.mock('@/lib/insurance/config', () => ({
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

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const POLICY_ID = '44444444-4444-4444-8444-444444444444';

const validJpegBytes = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

function createSupabaseMock(options: {
  order?: Record<string, unknown> | null;
  product?: Record<string, unknown> | null;
  policyRow?: Record<string, unknown> | null;
  claimResult?: Record<string, unknown>;
}) {
  const rpcMock = vi.fn(async (fnName: string) => {
    if (fnName === 'verify_insurance_activation_proof_ready') {
      return { data: true, error: null };
    }
    if (fnName === 'claim_customer_insurance_activation') {
      return {
        data: options.claimResult ?? {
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
    if (fnName === 'finalize_customer_insurance_activation') {
      return { data: true, error: null };
    }
    return { data: null, error: null };
  });

  const fromMock = vi.fn((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: options.order ?? null,
              error: null,
            }),
          }),
        }),
      };
    }
    if (table === 'products') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: options.product ?? null,
              error: null,
            }),
          }),
        }),
      };
    }
    if (table === 'order_insurance_policies') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: options.policyRow ?? {
                mycover_policy_number: 'MCA-POL-001',
                inspection_link: 'https://inspect.mycover.ai/1',
                claim_link: 'https://claim.mycover.ai/1',
                activation_failure_reason: null,
              },
              error: null,
            }),
          }),
        }),
      };
    }
    return {};
  });

  return {
    supabase: { from: fromMock, rpc: rpcMock } as unknown as SupabaseClient,
    rpcMock,
  };
}

const deliveredOrder = {
  id: ORDER_ID,
  merchant_id: 'merch-1',
  customer_id: 'cust-1',
  customer_name: 'Chidi Okafor',
  customer_email: 'chidi@example.com',
  customer_phone: '08012345678',
  shipping_address: { address: '12 Victoria Island, Lagos' },
  fulfillment_details: {
    imei: '356938035643809',
    serialNumber: 'SN-ORDER-999',
  },
  payment_status: 'paid',
  shipping_status: 'delivered',
  delivered_at: '2026-12-01T10:00:00Z',
  created_at: '2026-11-29T10:00:00Z',
  order_items: [
    {
      id: ITEM_ID,
      product_id: PRODUCT_ID,
      name: 'iPhone 16 Pro Max',
      variant_name: 'Black Titanium',
      has_assurance: true,
      assurance_fee: 90_000,
      price: 1_800_000,
      quantity: 1,
      image_url: 'https://cdn.ogabassey.com/iphone16.jpg',
      fulfillment_data: null,
    },
  ],
};

describe('activateOrderInsuranceForCustomer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUploadFile.mockResolvedValue({ upload_id: 'up_device_1' });
    mockCreateMyCoverClient.mockReturnValue({
      uploadFile: mockUploadFile,
      initiateGadgetPurchase: mockInitiateGadgetPurchase,
      getRequestStatus: mockGetRequestStatus,
    });
  });

  it('rejects orders that are not delivered yet', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: { ...deliveredOrder, shipping_status: 'shipped' },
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
      })
    ).rejects.toMatchObject({ code: 'ORDER_NOT_DELIVERED' });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('activates gadget protection using pre-filled fulfillment IMEI, uploaded photo, and polling', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
    });

    mockInitiateGadgetPurchase.mockResolvedValue({
      request_id: 'req_123',
      status: 'processing',
    });
    mockGetRequestStatus.mockResolvedValue({
      status: 'completed',
      policy: {
        id: 'mc_pol_1',
        policy_number: 'MCA-POL-001',
        purchase_id: 'pur_1',
        customer_id: 'mc_cust_1',
        amount: '90000',
        start_date: '2026-12-06',
        expiration_date: '2027-12-06',
        certificate_url: 'https://mycover.ai/cert.pdf',
      },
    });

    const result = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Male',
        dateOfBirth: '1995-05-10',
      },
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
      pollIntervalsMs: [0],
    });

    expect(mockUploadFile).toHaveBeenCalledTimes(1);
    expect(mockInitiateGadgetPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        imei: '356938035643809',
        serial_number: 'SN-ORDER-999',
        bought_for_self: true,
        image_url: 'up_device_1',
        device_purchase_date: '2026-12-01',
        value: 1_800_000,
      }),
      `baci-act-${ORDER_ID}-${ITEM_ID}`
    );
    expect(rpcMock).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: POLICY_ID,
        p_status: 'active',
        p_reference_id: `baci-act-${ORDER_ID}-${ITEM_ID}`,
        p_mycover_policy_id: 'mc_pol_1',
        p_server_proof: expect.objectContaining({
          issued_at: expect.any(String),
          signature: expect.any(String),
        }),
      })
    );
    expect(result).toEqual({
      policyId: POLICY_ID,
      status: 'active',
      policyNumber: 'MCA-POL-001',
      inspectionLink: 'https://inspect.mycover.ai/1',
      claimLink: 'https://claim.mycover.ai/1',
      alreadyExisted: false,
    });
  });

  it('routes laptops >= NGN 100,000 through Gadget Cover V2, enforces 10-char serial, and omits imei', async () => {
    const { supabase } = createSupabaseMock({
      order: {
        ...deliveredOrder,
        fulfillment_details: null,
        order_items: [
          {
            ...deliveredOrder.order_items[0],
            name: 'MacBook Air M3',
            price: 1_500_000,
          },
        ],
      },
      product: {
        id: PRODUCT_ID,
        name: 'MacBook Air M3',
        brand: 'Apple',
        category: 'Laptops',
        color: 'Silver',
        images: [],
      },
    });

    await expect(
      activateOrderInsuranceForCustomer({
        supabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Female',
          dateOfBirth: '1992-01-20',
          serialNumber: 'SHORT123',
        },
        uploadedPhoto: {
          blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
          filename: 'laptop.jpg',
        },
      })
    ).rejects.toBeInstanceOf(InsuranceActivationError);

    mockInitiateGadgetPurchase.mockResolvedValue({
      request_id: 'req_lap',
      status: 'processing',
    });
    mockGetRequestStatus.mockResolvedValue({ status: 'processing' });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Female',
        dateOfBirth: '1992-01-20',
        serialNumber: 'C02YM1234567',
      },
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'laptop.jpg',
      },
      pollIntervalsMs: [0],
    });

    expect(mockInitiateGadgetPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        device_type: 'Laptop',
        serial_number: 'C02YM1234567',
      }),
      expect.any(String)
    );
    expect(mockInitiateGadgetPurchase.mock.calls[0][0]).not.toHaveProperty(
      'imei'
    );
    expect(res.status).toBe('processing');
  });

  it('falls back to Laptop Insurance (Basic) for laptops under NGN 100,000', async () => {
    const { supabase } = createSupabaseMock({
      order: {
        ...deliveredOrder,
        fulfillment_details: null,
        order_items: [
          {
            ...deliveredOrder.order_items[0],
            name: 'Chromebook 11',
            price: 75_000,
          },
        ],
      },
      product: {
        id: PRODUCT_ID,
        name: 'Chromebook 11',
        brand: 'HP',
        category: 'Laptops',
        color: 'Black',
        images: [],
      },
    });

    mockInitiateGadgetPurchase.mockResolvedValue({
      request_id: 'req_lap_basic',
      status: 'processing',
    });
    mockGetRequestStatus.mockResolvedValue({ status: 'processing' });

    const res = await activateOrderInsuranceForCustomer({
      supabase,
      input: {
        orderId: ORDER_ID,
        orderItemId: ITEM_ID,
        gender: 'Female',
        dateOfBirth: '1992-01-20',
        serialNumber: '5CD1234567',
      },
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'laptop-basic.jpg',
      },
      pollIntervalsMs: [0],
    });

    expect(mockInitiateGadgetPurchase).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: '5776bfc5-a387-4980-8ca4-708c0f083314',
        device_type: 'Laptop',
        serial_number: '5CD1234567',
      }),
      expect.any(String)
    );
    expect(res.status).toBe('processing');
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
    });

    expect(mockInitiateGadgetPurchase).not.toHaveBeenCalled();
    expect(res.alreadyExisted).toBe(true);
    expect(res.status).toBe('active');
  });

  it('uses retry mycover_reference_id returned by claim RPC on retry after failed attempt', async () => {
    const retryRef = `baci-act-${ORDER_ID}-${ITEM_ID}-r1`;
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
      pollIntervalsMs: [0],
    });

    expect(mockInitiateGadgetPurchase).toHaveBeenCalledWith(
      expect.any(Object),
      retryRef
    );
    expect(res.status).toBe('processing');
  });

  it('throws FINALIZE_FAILED instead of stranding mycover_request_id when processing finalization fails', async () => {
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
        uploadedPhoto: {
          blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
          filename: 'phone.jpg',
        },
        pollIntervalsMs: [0],
      })
    ).rejects.toMatchObject({ code: 'FINALIZE_FAILED' });
  });

  it('rejects client deviceType overrides that conflict with server-classified phone or laptop items', async () => {
    const { supabase: phoneSupabase, rpcMock: phoneRpcMock } =
      createSupabaseMock({
        order: deliveredOrder,
        product: {
          id: PRODUCT_ID,
          name: 'iPhone 16 Pro Max',
          brand: 'Apple',
          category: 'Smartphones',
          color: 'Black',
          images: [],
        },
      });

    await expect(
      activateOrderInsuranceForCustomer({
        supabase: phoneSupabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Male',
          dateOfBirth: '1995-05-10',
          deviceType: 'Laptop',
          serialNumber: 'C02YM1234567',
        },
      })
    ).rejects.toMatchObject({ code: 'DEVICE_TYPE_MISMATCH', status: 400 });
    expect(phoneRpcMock).not.toHaveBeenCalled();

    const { supabase: laptopSupabase, rpcMock: laptopRpcMock } =
      createSupabaseMock({
        order: {
          ...deliveredOrder,
          order_items: [
            {
              ...deliveredOrder.order_items[0],
              name: 'MacBook Air M3',
              price: 1_500_000,
            },
          ],
        },
        product: {
          id: PRODUCT_ID,
          name: 'MacBook Air M3',
          brand: 'Apple',
          category: 'Laptops',
          color: 'Silver',
          images: [],
        },
      });

    await expect(
      activateOrderInsuranceForCustomer({
        supabase: laptopSupabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Female',
          dateOfBirth: '1992-01-20',
          deviceType: 'Phone',
          imei: '356938035643809',
        },
      })
    ).rejects.toMatchObject({ code: 'DEVICE_TYPE_MISMATCH', status: 400 });
    expect(laptopRpcMock).not.toHaveBeenCalled();
  });

  it('requires a real uploaded device photo instead of falling back to the catalog product image', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: ['https://cdn.ogabassey.com/iphone16.jpg'],
      },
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
      })
    ).rejects.toMatchObject({ code: 'PHOTO_REQUIRED', status: 400 });

    expect(rpcMock).not.toHaveBeenCalled();
    expect(mockInitiateGadgetPurchase).not.toHaveBeenCalled();
  });

  it('fails closed before claiming or calling MyCover when Vault preflight proof check returns false', async () => {
    const { supabase } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
    });

    const customRpc = vi.fn(async (fnName: string) => {
      if (fnName === 'verify_insurance_activation_proof_ready') {
        return { data: false, error: null };
      }
      return { data: null, error: null };
    });
    (supabase as unknown as { rpc: typeof customRpc }).rpc = customRpc;

    await expect(
      activateOrderInsuranceForCustomer({
        supabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Male',
          dateOfBirth: '1995-05-10',
        },
        uploadedPhoto: {
          blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
          filename: 'phone.jpg',
        },
      })
    ).rejects.toMatchObject({
      code: 'ACTIVATION_PROOF_UNAVAILABLE',
      status: 503,
    });

    expect(customRpc).toHaveBeenCalledTimes(1);
    expect(customRpc).toHaveBeenCalledWith(
      'verify_insurance_activation_proof_ready',
      expect.objectContaining({
        p_reference_id: `baci-act-${ORDER_ID}-${ITEM_ID}`,
      })
    );
    expect(mockInitiateGadgetPurchase).not.toHaveBeenCalled();
  });

  it('finalizes immediately when initiateGadgetPurchase returns a top-level policy without nested policy or request_id', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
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

  it('preserves processing state and reference when initiateGadgetPurchase fails with a 5xx/ambiguous error', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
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

  it('marks policy failed when initiateGadgetPurchase returns a 4xx provider rejection', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
    });

    const { MyCoverError } = await import('@/lib/mycover');
    mockInitiateGadgetPurchase.mockRejectedValueOnce(
      new MyCoverError('Invalid serial number', 400)
    );

    await expect(
      activateOrderInsuranceForCustomer({
        supabase,
        input: {
          orderId: ORDER_ID,
          orderItemId: ITEM_ID,
          gender: 'Male',
          dateOfBirth: '1995-05-10',
        },
        uploadedPhoto: {
          blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
          filename: 'phone.jpg',
        },
      })
    ).rejects.toMatchObject({
      code: 'ACTIVATION_FAILED',
      status: 400,
    });

    expect(rpcMock).toHaveBeenCalledWith(
      'finalize_customer_insurance_activation',
      expect.objectContaining({
        p_policy_id: POLICY_ID,
        p_status: 'failed',
        p_failure_reason: 'Invalid serial number',
      })
    );
  });

  it('preserves processing reservation when initiateGadgetPurchase returns ambiguous 408 or 429', async () => {
    const { MyCoverError } = await import('@/lib/mycover');

    for (const status of [408, 429]) {
      const { supabase, rpcMock } = createSupabaseMock({
        order: deliveredOrder,
        product: {
          id: PRODUCT_ID,
          name: 'iPhone 16 Pro Max',
          brand: 'Apple',
          category: 'Smartphones',
          color: 'Black',
          images: [],
        },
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
        uploadedPhoto: {
          blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
          filename: 'phone.jpg',
        },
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
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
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

  it('persists provider-generated reference_id separately from local idempotency reference', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: {
        id: PRODUCT_ID,
        name: 'iPhone 16 Pro Max',
        brand: 'Apple',
        category: 'Smartphones',
        color: 'Black',
        images: [],
      },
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
      uploadedPhoto: {
        blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
        filename: 'phone.jpg',
      },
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
