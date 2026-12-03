import { expect, it } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import {
  buildJumiaCanonicalFields,
  buildJumiaImportItemFields,
} from './order-sync-import-fields';
import {
  buildCanonicalJumiaOrderPayload,
  buildOrderItems,
} from './order-sync-mappers';
import { row } from './web-order-sync.test-helpers';

it('keeps provider-derived fields separate from storage identity and the import clock', () => {
  const projection = buildJumiaCanonicalFields(order, [
    { ...item, paidPrice: 0 },
  ]);
  expect(projection).toMatchObject({
    expected_item_count: 1,
    total: 250_000,
    subtotal: 255_000,
  });
  expect(projection).not.toHaveProperty('merchant_id');
  expect(projection).not.toHaveProperty('tracking_token');
  expect(projection).not.toHaveProperty('imported_at');
  expect(buildJumiaImportItemFields([{ ...item, paidPrice: 0 }])).toEqual([
    {
      product_id: null,
      name: 'Samsung Phone',
      price: 0,
      quantity: 1,
      image_url: 'https://example.com/phone.jpg',
      line_id: 1,
      line_extension_amount: 0,
      item_description: 'Samsung Phone',
      sellers_item_id: 'SKU-1',
      fulfillment_data: {
        source_platform: 'jumia',
        jumia_order_item_id: 'item-1',
        seller_sku: 'SKU-1',
        status: 'ready_to_ship',
      },
    },
  ]);
});

it('preserves the legacy order and item JSON field sequence', () => {
  const orderKeys = Object.keys(
    buildCanonicalJumiaOrderPayload(
      row,
      order,
      'legacy-tracking',
      [item],
      '2026-04-25T08:03:00Z'
    )
  );
  const lineKeys = Object.keys(
    buildOrderItems('legacy-order', [item], '2026-04-25T08:03:00Z')[0] ?? {}
  );
  expect(orderKeys.join(' ')).toBe(
    'merchant_id order_number customer_name customer_email customer_phone shipping_status payment_status total subtotal shipping_fee tax_amount discount_amount currency original_currency original_total source payment_method notes shipping_address tracking_token created_at updated_at external_source external_id imported_at import_metadata'
  );
  expect(lineKeys.join(' ')).toBe(
    'order_id product_id name price quantity image_url line_id line_extension_amount item_description sellers_item_id fulfillment_data created_at'
  );
});
