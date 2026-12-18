import type { ManualOrderDraft, ProductDraft } from '@baci/shared/contracts';

export function resolveInitialProductDraft(
  draft: ProductDraft,
  frozen: Record<string, unknown> | null
) {
  return {
    name: typeof frozen?.name === 'string' ? frozen.name : draft.name,
    priceText: String(
      typeof frozen?.price === 'number' ? frozen.price : draft.price
    ),
    stockText: String(
      typeof frozen?.stockQuantity === 'number'
        ? frozen.stockQuantity
        : draft.stockQuantity
    ),
    description:
      typeof frozen?.description === 'string'
        ? frozen.description
        : draft.description,
    status: (frozen?.status === 'draft' || frozen?.status === 'active'
      ? frozen.status
      : draft.status) as 'draft' | 'active',
  };
}

export function resolveInitialOrderDraft(
  draft: ManualOrderDraft,
  frozen: Record<string, unknown> | null
) {
  return {
    customerName:
      typeof frozen?.customerName === 'string'
        ? frozen.customerName
        : draft.customerName,
    customerPhone:
      typeof frozen?.customerPhone === 'string'
        ? frozen.customerPhone
        : (draft.customerPhone ?? ''),
    paymentStatus: (frozen?.paymentStatus === 'unpaid' ||
    frozen?.paymentStatus === 'partially_paid' ||
    frozen?.paymentStatus === 'paid'
      ? frozen.paymentStatus
      : draft.paymentStatus) as 'unpaid' | 'partially_paid' | 'paid',
    partialAmountText:
      typeof frozen?.partialAmount === 'number'
        ? String(frozen.partialAmount)
        : draft.partialAmount !== undefined
          ? String(draft.partialAmount)
          : '',
    notes:
      typeof frozen?.notes === 'string' ? frozen.notes : (draft.notes ?? ''),
  };
}

export function validateProductDraftInputs(
  name: string,
  priceText: string,
  stockText: string
): { price: number; stockQuantity: number } | null {
  const trimmedPrice = priceText.trim();
  const price = Number(trimmedPrice);
  const trimmedStock = stockText.trim();
  const isWholeStock = /^\d+$/.test(trimmedStock);
  const stockQuantity = isWholeStock ? Number(trimmedStock) : Number.NaN;
  if (
    !name.trim() ||
    !trimmedPrice ||
    !Number.isFinite(price) ||
    price < 0 ||
    !isWholeStock ||
    !Number.isSafeInteger(stockQuantity)
  ) {
    return null;
  }
  return { price, stockQuantity };
}
