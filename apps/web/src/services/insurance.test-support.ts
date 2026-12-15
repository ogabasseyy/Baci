import { vi } from 'vitest';

export const VALID_ORDER_ID = 'order-123';
export const VALID_MERCHANT_ID = 'merchant-456';

export const mockDeviceDetails = {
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

export const mockOrderWithInsurance = {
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

export const mockOrderWithoutInsurance = {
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

export const mockMyCoverGadgetPolicy = {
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

export function wireOrderSupabaseMock(
  fromMock: ReturnType<typeof vi.fn>,
  orderData: unknown,
  insertSpy?: ReturnType<typeof vi.fn>,
  options?: {
    legacyPolicies?: unknown[];
    conflictRows?: unknown[];
    updateSpy?: (patch: unknown) => void;
  }
) {
  fromMock.mockImplementation((table: string) => {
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

export function stubImageFetch() {
  vi.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'image/jpeg' }),
    arrayBuffer: () =>
      Promise.resolve(
        new Uint8Array([
          0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00,
          0x01,
        ]).buffer
      ),
  } as Response);
}
