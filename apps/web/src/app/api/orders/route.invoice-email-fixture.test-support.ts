import { vi } from 'vitest';
import {
  buildPilotMockSupabase,
  CUSTOMER_ID,
} from './route.redvault-pilot-fixtures.test-support';

export function createInvoiceEmailSupabaseMock() {
  const itemSnapshot = {
    id: 'order-item-1',
    product_id: 'p-1',
    name: 'Widget',
    quantity: 1,
    price: 1000,
    has_assurance: true,
    assurance_fee: 50,
    line_extension_amount: 1050,
    vat_category_code: 'S',
    vat_rate: 7.5,
    vat_amount: 0,
    unit_code: 'EA',
  };
  const snapshotReads = [
    { data: [], error: null },
    { data: [itemSnapshot], error: null },
  ];
  const responses: Record<string, { data: unknown; error: null }> = {
    create_storefront_order: {
      data: [
        {
          id: 'order-id',
          order_number: 'ORD-123',
          total: 1050,
          subtotal: 1050,
          shipping_fee: 0,
          customer_id: CUSTOMER_ID,
          tracking_token: 'track-invoice-1',
        },
      ],
      error: null,
    },
    has_storefront_order_idempotency_key: { data: false, error: null },
    get_order_variant_overrides: { data: [], error: null },
    persist_storefront_order_delivery_metadata: { data: false, error: null },
    claim_immediate_order_notification_with_proof: {
      data: [
        {
          claimed: true,
          claim_status: 'processing',
          claim_token: 'lease-default-1',
        },
      ],
      error: null,
    },
    mark_immediate_order_notification_started_with_proof: {
      data: true,
      error: null,
    },
  };
  const readSnapshot = vi.fn(() => snapshotReads.shift() ?? snapshotReads[0]);
  return {
    ...buildPilotMockSupabase({ merchantVatRegistrationStatus: 'registered' }),
    rpc: vi.fn(async (name: string, _params?: unknown) =>
      name === 'get_invoice_artifact_order_items'
        ? readSnapshot()
        : (responses[name] ?? { data: null, error: null })
    ),
  };
}
