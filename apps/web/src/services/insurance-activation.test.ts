// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activateOrderInsuranceForCustomer,
  InsuranceActivationError,
} from './insurance-activation';
import {
  createSupabaseMock,
  deliveredOrder,
  ITEM_ID,
  iphoneProduct,
  macbookProduct,
  makeUploadedPhoto,
  ORDER_ID,
  POLICY_ID,
  PRODUCT_ID,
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
      product: iphoneProduct,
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
      uploadedPhoto: makeUploadedPhoto(),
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
      product: macbookProduct,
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
        uploadedPhoto: makeUploadedPhoto('laptop.jpg'),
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
      uploadedPhoto: makeUploadedPhoto('laptop.jpg'),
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
      uploadedPhoto: makeUploadedPhoto('laptop-basic.jpg'),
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
});
