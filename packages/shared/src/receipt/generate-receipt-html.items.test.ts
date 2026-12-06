import { describe, expect, it } from 'vitest';
import { generateReceiptHtml } from './generate-receipt-html';
import { receiptTestFactory } from './receipt-test-factory';
import type { ReceiptOrder } from './types';

const { createReceiptMerchant, createReceiptOrder } = receiptTestFactory;

describe('generateReceiptHtml items', () => {
  it('includes the variant label in receipt item rows', () => {
    const html = generateReceiptHtml(
      createReceiptOrder(),
      createReceiptMerchant()
    );

    expect(html).toContain('<div>Samsung Galaxy S22 Ultra</div>');
    expect(html).toContain('variant-chip--option">Black</span>');
    expect(html).toContain('variant-chip--capacity">256GB</span>');
  });

  it('includes the selected condition alongside variant labels in receipt item rows', () => {
    const receiptItem = {
      product_name: '13" MacBook Air M2 (2022)',
      condition: 'open_box',
      variant_name: '512GB',
      quantity: 1,
      price: 690000,
    } as ReceiptOrder['items'][number];

    const html = generateReceiptHtml(
      createReceiptOrder({ items: [receiptItem] }),
      createReceiptMerchant()
    );

    expect(html).toContain('<div>13&quot; MacBook Air M2 (2022)</div>');
    expect(html).toContain('variant-chip--condition">Open Box</span>');
    expect(html).toContain('variant-chip--capacity">512GB</span>');
  });

  it('does not duplicate the condition when the variant label already contains it', () => {
    const receiptItem = {
      product_name: '13" MacBook Air M2 (2022)',
      condition: 'open_box',
      variant_name: 'Open Box / 512GB',
      quantity: 1,
      price: 690000,
    } as ReceiptOrder['items'][number];

    const html = generateReceiptHtml(
      createReceiptOrder({ items: [receiptItem] }),
      createReceiptMerchant()
    );

    expect(html).toContain('<div>13&quot; MacBook Air M2 (2022)</div>');
    expect(html).toContain('variant-chip--condition">Open Box</span>');
    expect(html).toContain('variant-chip--capacity">512GB</span>');
    expect(html.match(/>Open Box<\/span>/g)).toHaveLength(1);
  });

  it('prefers one IMEI ticket when both device identifiers are saved', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          imei: '353456789012345',
          serialNumber: 'SN-123',
        },
      }),
      createReceiptMerchant()
    );

    expect(html).not.toContain('Fulfillment Details');
    expect(html).toContain('IMEI');
    expect(html).toContain('353456789012345');
    expect(html).not.toContain('SN-123');
    expect(html).toContain('class="device-id-ticket"');
    expect(html).toContain(
      'class="device-id-ticket-outline" aria-hidden="true"'
    );
  });

  it('falls back to legacy serial_number when serialNumber is blank', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          serialNumber: ' ',
          serial_number: 'SN-LEGACY-123',
        },
      }),
      createReceiptMerchant()
    );

    expect(html).toContain('S/N');
    expect(html).toContain('SN-LEGACY-123');
    expect(html).toMatch(/cell-item[\s\S]*S\/N: SN-LEGACY-123/);
    expect(html).not.toContain('Fulfillment Details');
  });

  it('renders a serial-number ticket on the matching line item', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        items: [
          {
            product_name: 'Samsung Galaxy Buds4 Pro',
            quantity: 1,
            price: 150000,
            fulfillment_details: {
              serialNumber: '5CG3274K21',
            },
          },
          {
            product_name: 'Hp pen',
            quantity: 1,
            price: 40000,
          },
        ],
      }),
      createReceiptMerchant()
    );

    const budsRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('Samsung Galaxy Buds4 Pro')
      ) ?? '';
    const penRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('Hp pen')
      ) ?? '';

    expect(budsRow).toContain('class="device-id-ticket"');
    expect(budsRow).toContain('fulfillment-key">S/N');
    expect(budsRow).toContain('fulfillment-val">5CG3274K21');
    expect(penRow).not.toContain('5CG3274K21');
    expect(html).not.toContain('Fulfillment Details');
  });

  it('attaches order-level fulfillment details to the first device item', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          imei: '353456789012345',
          serialNumber: 'SN-123',
        },
        items: [
          {
            product_name: 'Leather Case',
            quantity: 1,
            price: 25000,
          },
          {
            product_name: 'iPhone 15 Pro',
            quantity: 1,
            price: 500000,
          },
        ],
      }),
      createReceiptMerchant()
    );

    expect(html).not.toMatch(
      /Leather Case[\s\S]*IMEI: 353456789012345[\s\S]*iPhone 15 Pro/
    );
    expect(html).toMatch(/iPhone 15 Pro[\s\S]*IMEI: 353456789012345/);
  });

  it('prefers item-level fulfillment details over order-level fallback details', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          imei: '111111111111111',
          serialNumber: 'ORDER-SERIAL',
        },
        items: [
          {
            product_name: 'Samsung Galaxy S22 Ultra',
            quantity: 1,
            price: 500000,
            fulfillment_details: {
              imei: '222222222222222',
              serialNumber: 'ITEM-SERIAL',
            },
          },
        ],
      }),
      createReceiptMerchant()
    );

    const itemRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('Samsung Galaxy S22 Ultra')
      ) ?? '';
    expect(itemRow).toContain('IMEI: 222222222222222');
    expect(itemRow).not.toContain('S/N: ITEM-SERIAL');
    expect(itemRow).not.toContain('IMEI: 111111111111111');
    expect(itemRow).not.toContain('S/N: ORDER-SERIAL');
  });

  it('uses order-level fulfillment fallback on only one device item', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          imei: '353456789012345',
          serialNumber: 'SN-123',
        },
        items: [
          {
            product_name: 'iPhone 15 Pro',
            quantity: 1,
            price: 500000,
          },
          {
            product_name: 'Samsung Galaxy S22 Ultra',
            quantity: 1,
            price: 450000,
          },
        ],
      }),
      createReceiptMerchant()
    );

    const itemRows = (html.match(/<tr[\s\S]*?<\/tr>/g) ?? [])
      .filter((row) => /iPhone 15 Pro|Samsung Galaxy S22 Ultra/.test(row))
      .join('\n');
    expect(itemRows.match(/IMEI: 353456789012345/g) ?? []).toHaveLength(1);
  });

  it('renders order-level fulfillment items under their matching receipt rows', () => {
    const html = generateReceiptHtml(
      createReceiptOrder({
        fulfillment_details: {
          items: [
            {
              imei: '111111111111111',
              orderItemId: 'item-phone',
              productName: 'iPhone 15 Pro',
            },
            {
              orderItemId: 'item-ipad',
              productName: '13" iPad Air',
              serialNumber: 'IPAD-SERIAL-2',
            },
          ],
        },
        items: [
          {
            id: 'item-phone',
            product_name: 'iPhone 15 Pro',
            quantity: 1,
            price: 500000,
          },
          {
            id: 'item-ipad',
            product_name: '13" iPad Air',
            quantity: 1,
            price: 800000,
          },
        ],
      }),
      createReceiptMerchant()
    );

    const phoneRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('iPhone 15 Pro')
      ) ?? '';
    const ipadRow =
      (html.match(/<tr[\s\S]*?<\/tr>/g) ?? []).find((row) =>
        row.includes('13&quot; iPad Air')
      ) ?? '';

    expect(phoneRow).toContain('IMEI: 111111111111111');
    expect(phoneRow).not.toContain('IPAD-SERIAL-2');
    expect(ipadRow).toContain('S/N: IPAD-SERIAL-2');
    expect(ipadRow).not.toContain('111111111111111');
  });
});
