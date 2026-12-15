// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activateOrderInsuranceForCustomer } from './insurance-activation';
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

describe('activateOrderInsuranceForCustomer validation & failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUploadFile.mockResolvedValue({ upload_id: 'up_device_1' });
    mockCreateMyCoverClient.mockReturnValue({
      uploadFile: mockUploadFile,
      initiateGadgetPurchase: mockInitiateGadgetPurchase,
      getRequestStatus: mockGetRequestStatus,
    });
  });

  it('rejects client deviceType overrides that conflict with server-classified phone or laptop items', async () => {
    const { supabase: phoneSupabase, rpcMock: phoneRpcMock } =
      createSupabaseMock({
        order: deliveredOrder,
        product: iphoneProduct,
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
        product: macbookProduct,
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
      product: iphoneProduct,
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
        uploadedPhoto: makeUploadedPhoto(),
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

  it('marks policy failed when initiateGadgetPurchase returns a 4xx provider rejection', async () => {
    const { supabase, rpcMock } = createSupabaseMock({
      order: deliveredOrder,
      product: iphoneProduct,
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
        uploadedPhoto: makeUploadedPhoto(),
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
});
