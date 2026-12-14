import { describe, expect, it } from 'vitest';
import {
  buildBaseMerchantPolicyRow,
  buildMerchantRetryReference,
  buildReclaimedMerchantRowPatch,
} from './insurance-merchant-row';

describe('buildBaseMerchantPolicyRow', () => {
  it('builds a gadget policy row with normalized IMEI and default provider', () => {
    const row = buildBaseMerchantPolicyRow({
      orderId: 'order-1',
      customerId: null,
      merchantId: 'merch-1',
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      customerPhone: '+2348000000000',
      itemId: 'item-1',
      itemProductId: null,
      itemName: 'iPhone 15 Pro',
      productId: 'prod-mc-1',
      referenceId: 'baci-merch-order-1-item-1',
      insuredValue: 900_000,
      isLaptop: false,
      serialNumber: 'SN-123',
      imei: '',
      resolvedDeviceType: 'Phone',
      deviceMake: 'Apple',
      deviceModel: 'iPhone 15 Pro',
      normalizedColor: 'Black',
    });

    expect(row.policy_type).toBe('gadget');
    expect(row.provider_name).toBe('Sovereign Trust Insurance Plc');
    expect(row.items_insured).toMatchObject({
      imei: null,
      serial_number: 'SN-123',
      device_type: 'Phone',
    });
  });

  it('builds a laptop policy row with explicit provider name', () => {
    const row = buildBaseMerchantPolicyRow({
      orderId: 'order-2',
      customerId: 'cust-2',
      merchantId: 'merch-1',
      customerName: 'Grace Hopper',
      customerEmail: 'grace@example.com',
      customerPhone: '+2348000000001',
      itemId: 'item-2',
      itemProductId: 'prod-2',
      itemName: 'MacBook Pro',
      productId: 'prod-mc-lap',
      referenceId: 'baci-merch-order-2-item-2',
      insuredValue: 1_500_000,
      isLaptop: true,
      providerName: 'Custom Insurer',
      serialNumber: 'C02XYZ',
      imei: '12345',
      resolvedDeviceType: 'Laptop',
      deviceMake: 'Apple',
      deviceModel: 'MacBook Pro',
      normalizedColor: 'Silver',
    });

    expect(row.policy_type).toBe('laptop');
    expect(row.provider_name).toBe('Custom Insurer');
    expect(row.items_insured).toMatchObject({
      imei: '12345',
      product_id: 'prod-2',
    });
  });

  it('builds unique suffixed retry references and clears stale fields on reclaim patches', () => {
    const baseRef = 'baci-merch-order-1-item-1';
    const refA = buildMerchantRetryReference(baseRef);
    const refB = buildMerchantRetryReference(baseRef);

    expect(refA).toMatch(/^baci-merch-order-1-item-1-r\d+-[0-9a-f]{8}$/);
    expect(refB).toMatch(/^baci-merch-order-1-item-1-r\d+-[0-9a-f]{8}$/);
    expect(refA).not.toBe(refB);

    const baseRow = buildBaseMerchantPolicyRow({
      orderId: 'order-1',
      customerId: 'cust-1',
      merchantId: 'merch-1',
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      customerPhone: '+2348000000000',
      itemId: 'item-1',
      itemName: 'iPhone 15 Pro',
      productId: 'prod-mc-1',
      referenceId: baseRef,
      insuredValue: 900_000,
      isLaptop: false,
      serialNumber: 'SN-123',
      resolvedDeviceType: 'Phone',
      deviceMake: 'Apple',
      deviceModel: 'iPhone 15 Pro',
      normalizedColor: 'Black',
    });

    const patch = buildReclaimedMerchantRowPatch(baseRow, refA, 45_000);
    expect(patch).toMatchObject({
      mycover_reference_id: refA,
      mycover_provider_reference_id: null,
      mycover_request_id: null,
      mycover_policy_id: null,
      mycover_policy_number: null,
      inspection_link: null,
      claim_link: null,
      inspection_status: 'pending',
      activation_failure_reason: null,
      premium_amount: 45_000,
      status: 'processing',
    });
  });
});
