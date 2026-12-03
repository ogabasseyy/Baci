import { formatOrderItemDisplayOptionParts } from '../lib/order-item-display';
import { normalizeCanonicalProductCondition } from '../lib/product-condition';
import { escapeHtml } from './escape-html';
import {
  getReceiptFulfillmentRowsFromDetails,
  getReceiptFulfillmentSummary,
  isDeviceReceiptItemName,
  normalizeReceiptFulfillmentDetails,
  type ReceiptFulfillmentRow,
  resolveReceiptItemFulfillmentDetails,
  shouldAttachFulfillmentToItem,
} from './receipt-fulfillment';
import {
  getReceiptItemDetailLines,
  getReceiptItemLineTotal,
  type MoneyFormatter,
} from './receipt-money';
import type { ReceiptOrder } from './types';

// Item-line rendering for the shared receipt HTML, split out so the
// section module stays under the 300-line gate. Line math and labels
// come from the shared receipt-money helpers the emailed PDF consumes
// too, so the preview can never disagree with the sent document.

function renderReceiptItemMetaHtml(
  item: ReceiptOrder['items'][number]
): string {
  const lines = getReceiptItemDetailLines(item);
  if (lines.length === 0) return '';
  return `<div class="cell-line-meta">${lines
    .map((line) => `<div>${escapeHtml(line)}</div>`)
    .join('')}</div>`;
}

export function renderItemRows(
  order: ReceiptOrder,
  formatMoney: MoneyFormatter
): string {
  if (order.items.length === 0) {
    const fulfillmentHtml = renderDeviceIdTicket(
      getReceiptFulfillmentRowsFromDetails(order.fulfillment_details)
    );
    return `<tr><td colspan="5" style="text-align:center;padding:16px;color:#9ca3af;">No items${fulfillmentHtml}</td></tr>`;
  }

  const hasDeviceItem = order.items.some((item) =>
    isDeviceReceiptItemName(item.product_name || item.name || '')
  );

  let orderFallbackEmitted = false;

  return order.items
    .map((item, index) => {
      const baseName = item.product_name || item.name || 'Item';
      const optionParts = formatOrderItemDisplayOptionParts({
        baseName,
        condition: item.condition,
        variantName: item.variant_name,
      });

      let fulfillmentRows: ReceiptFulfillmentRow[] = [];
      let fulfillmentSummary: string | null = null;

      const itemFulfillmentDetails = normalizeReceiptFulfillmentDetails(
        item.fulfillment_details
      ) ||
        resolveReceiptItemFulfillmentDetails(
          order.fulfillment_details,
          item
        ) || {
          imei: item.fulfillment_details?.imei || item.imei,
          serialNumber:
            item.fulfillment_details?.serialNumber || item.serialNumber,
          serial_number:
            item.fulfillment_details?.serial_number || item.serial_number,
        };
      const itemSummary = getReceiptFulfillmentSummary({
        imei: itemFulfillmentDetails.imei,
        serialNumber: itemFulfillmentDetails.serialNumber,
        serial_number: itemFulfillmentDetails.serial_number,
      });

      if (itemSummary) {
        fulfillmentSummary = itemSummary;
        fulfillmentRows = getReceiptFulfillmentRowsFromDetails(
          itemFulfillmentDetails
        );
      } else if (order.fulfillment_details) {
        const shouldUseOrderFallback = shouldAttachFulfillmentToItem({
          hasDeviceItem,
          index,
          itemName: baseName,
        });
        const orderSummary = getReceiptFulfillmentSummary(
          order.fulfillment_details
        );

        // If an order has only order-level identifiers, attach them to the
        // first item so single-line non-device invoices still show the data.
        if (orderSummary && shouldUseOrderFallback && !orderFallbackEmitted) {
          fulfillmentSummary = orderSummary;
          fulfillmentRows = getReceiptFulfillmentRowsFromDetails(
            order.fulfillment_details
          );
          orderFallbackEmitted = true;
        }
      }

      const descriptionHtml = renderItemDescriptionHtml({
        baseName,
        description: item.description,
        fulfillmentSummary,
        fulfillmentRows,
        optionParts,
        variantName: item.variant_name ?? undefined,
      });

      return `
      <tr class="${index % 2 === 1 ? 'zebra' : ''}">
        <td class="cell-num">${index + 1}</td>
        <td class="cell-item">
          <div>${escapeHtml(baseName)}</div>
          ${renderVariantChips(optionParts)}
          ${descriptionHtml}
          ${renderReceiptItemMetaHtml(item)}
          ${renderDeviceIdTicket(fulfillmentRows)}
        </td>
        <td class="cell-qty">${item.quantity}</td>
        <td class="cell-price">${formatMoney(item.price)}</td>
        <td class="cell-total">${formatMoney(getReceiptItemLineTotal(item))}</td>
      </tr>`;
    })
    .join('');
}

function renderVariantChips(parts: string[]) {
  if (parts.length === 0) return '';

  return `<div class="cell-fulfillment-grid">${parts
    .map((label) => {
      const type = normalizeCanonicalProductCondition(label)
        ? 'condition'
        : /^\d+(?:[.,]\d+)?\s*(?:TB|GB|MB)\b/i.test(label)
          ? 'capacity'
          : 'option';
      return `<span class="variant-chip variant-chip--${type}">${escapeHtml(label)}</span>`;
    })
    .join('')}</div>`;
}

function renderDeviceIdTicket(rows: ReceiptFulfillmentRow[]) {
  // Use one device identifier per printed item: IMEI where available, S/N
  // otherwise. This is a display preference; the stored IDs are untouched.
  const row = rows.find(({ label }) => label === 'IMEI') ?? rows[0];
  if (!row) return '';

  const accessibleLabel = `${row.label}: ${row.value}`;
  return `<div class="device-id-ticket" aria-label="${escapeHtml(accessibleLabel)}"><svg class="device-id-ticket-outline" aria-hidden="true" viewBox="0 0 180 28" preserveAspectRatio="none"><path d="M8 1h164q7 0 7 7v1a5 5 0 0 0 0 10v1q0 7-7 7H8q-7 0-7-7v-1a5 5 0 0 0 0-10V8q0-7 7-7Z" vector-effect="non-scaling-stroke"/></svg><span class="fulfillment-key">${escapeHtml(row.label)}</span><span class="fulfillment-val">${escapeHtml(row.value)}</span></div>`;
}

function normalizeDescriptionComparison(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getItemDescriptionLines({
  baseName,
  description,
  fulfillmentSummary,
  fulfillmentRows,
  optionParts,
  variantName,
}: {
  baseName: string;
  description?: string | null;
  fulfillmentSummary: string | null;
  fulfillmentRows: ReceiptFulfillmentRow[];
  optionParts: string[];
  variantName?: string;
}): string[] {
  if (!description) {
    return [];
  }

  const options = optionParts.join(' / ');
  const duplicateValues = [
    baseName,
    options ? `${baseName} (${options})` : null,
    options,
    ...optionParts,
    variantName,
    fulfillmentSummary,
    ...fulfillmentRows.map(({ label, value }) => `${label}: ${value}`),
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .map(normalizeDescriptionComparison);

  return description
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .filter(
      (line) => !duplicateValues.includes(normalizeDescriptionComparison(line))
    );
}

function renderItemDescriptionHtml(
  params: Parameters<typeof getItemDescriptionLines>[0]
) {
  const lines = getItemDescriptionLines(params);
  if (lines.length === 0) {
    return '';
  }

  return `<div class="cell-item-description">${lines.map(escapeHtml).join('<br>')}</div>`;
}
