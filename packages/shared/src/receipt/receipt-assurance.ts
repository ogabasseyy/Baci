import { ASSURANCE_LINE_NAME } from './assurance-line-name';
import type { ReceiptOrder } from './types';

/**
 * VAT-free assurance premium reconciliation for the shared VAT breakdown.
 * Mirrors apps/web's insurance-assurance-line so every renderer (emailed
 * PDF, mobile preview, shared HTML) totals the premium identically:
 * VAT-registered orders carry the premium in an `O` subtotal, while
 * fully outside-scope orders reconcile `O` up to the tax-exclusive
 * total (BT-109). Idempotent: when the rows already span the target
 * the gap is ~0 and nothing changes, so pre-reconciled inputs pass
 * through untouched and double-counting is impossible.
 */
export const ASSURANCE_TAX_EXEMPTION_REASON =
  'Insurance premium — outside scope of VAT';

export interface AssuranceTaxSubtotalRow {
  vat_category_code?: string | null;
  vat_rate?: number | null;
  taxable_amount?: number | null;
  tax_amount?: number | null;
  exemption_reason?: string | null;
}

/** Sum positive finite assurance fees across order item rows. */
export function sumAssuranceFeeTotals(
  items: ReadonlyArray<{ assurance_fee?: unknown } | null | undefined>
): number {
  const total = items.reduce((sum, item) => {
    const fee = Number(item?.assurance_fee ?? 0);
    return sum + (Number.isFinite(fee) && fee > 0 ? fee : 0);
  }, 0);
  return Number(total.toFixed(2));
}

export function buildAssuranceReceiptItem(
  total: number
): ReceiptOrder['items'][number] {
  return {
    product_name: ASSURANCE_LINE_NAME,
    name: ASSURANCE_LINE_NAME,
    quantity: 1,
    price: total,
    line_extension_amount: total,
    unit_code: 'EA',
    vat_category_code: 'O',
    vat_rate: 0,
    vat_amount: 0,
  };
}

export function getReceiptProductExtension(
  item: Pick<
    ReceiptOrder['items'][number],
    'price' | 'quantity' | 'line_extension_amount' | 'assurance_fee'
  >
): number {
  const productAmount = Math.round(item.price * item.quantity * 100);
  const extension = item.line_extension_amount;
  if (extension == null) return productAmount / 100;

  // Some older writers folded the premium into the stored extension.
  // Preserve other explicit prices and negotiated line totals.
  const premium = Math.round(sumAssuranceFeeTotals([item]) * 100);
  return premium > 0 && Math.round(extension * 100) === productAmount + premium
    ? productAmount / 100
    : extension;
}

export function itemizeReceiptAssurance(
  items: ReceiptOrder['items']
): ReceiptOrder['items'] {
  const assuranceTotal = sumAssuranceFeeTotals(items);
  if (assuranceTotal <= 0) return items;

  const productItems = items.map((item) => {
    const extension = item.line_extension_amount;
    if (extension == null) return item;
    const productExtension = getReceiptProductExtension(item);
    return productExtension !== extension
      ? { ...item, line_extension_amount: productExtension }
      : item;
  });

  const hasItemizedPremium = productItems.some(
    (item) =>
      !item.id &&
      !item.product_id &&
      item.product_name === ASSURANCE_LINE_NAME &&
      item.vat_category_code === 'O' &&
      item.line_extension_amount === assuranceTotal
  );
  return hasItemizedPremium
    ? productItems
    : [...productItems, buildAssuranceReceiptItem(assuranceTotal)];
}

export function reconcileAssuranceTaxSubtotals(
  taxSubtotals: Array<AssuranceTaxSubtotalRow | null>,
  documentTaxExclusive: number,
  assuranceTotal: number
): void {
  const existingTaxable = taxSubtotals.reduce(
    (sum, subtotal) =>
      sum +
      (typeof subtotal?.taxable_amount === 'number' &&
      Number.isFinite(subtotal.taxable_amount)
        ? subtotal.taxable_amount
        : 0),
    0
  );
  // A positive-rate subtotal means a VAT category is present (shipping /
  // discount live there); otherwise every amount is outside-scope.
  const hasTaxableCategory = taxSubtotals.some(
    (subtotal) =>
      typeof subtotal?.vat_rate === 'number' && subtotal.vat_rate > 0
  );
  const existing = taxSubtotals.find(
    (subtotal) =>
      subtotal?.vat_category_code === 'O' && (subtotal?.tax_amount ?? 0) === 0
  );
  const alreadyItemized = existing?.exemption_reason?.includes(
    ASSURANCE_TAX_EXEMPTION_REASON
  );
  // Stored taxable product rows can exclude shipping and discounts.
  // Those adjustments must never change the recorded insurance premium.
  const gap = hasTaxableCategory
    ? alreadyItemized
      ? 0
      : Number(assuranceTotal.toFixed(2))
    : Number((documentTaxExclusive - existingTaxable).toFixed(2));
  if (gap <= 0) return;

  if (existing) {
    if (hasTaxableCategory) {
      existing.exemption_reason = existing.exemption_reason
        ? `${existing.exemption_reason}; ${ASSURANCE_TAX_EXEMPTION_REASON}`
        : ASSURANCE_TAX_EXEMPTION_REASON;
    }
    existing.taxable_amount = Number(
      (
        (typeof existing.taxable_amount === 'number' &&
        Number.isFinite(existing.taxable_amount)
          ? existing.taxable_amount
          : 0) + gap
      ).toFixed(2)
    );
    return;
  }

  taxSubtotals.push({
    vat_category_code: 'O',
    vat_rate: 0,
    taxable_amount: gap,
    tax_amount: 0,
    exemption_reason: ASSURANCE_TAX_EXEMPTION_REASON,
  });
}
