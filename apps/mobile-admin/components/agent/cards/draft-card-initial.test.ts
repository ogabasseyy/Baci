import {
  type ManualOrderDraft,
  MERCHANT_AGENT_CONTRACT_VERSION,
  type ProductDraft,
} from '@baci/shared/contracts';
import { describe, expect, it } from 'vitest';
import {
  resolveInitialOrderDraft,
  resolveInitialProductDraft,
  validateProductDraftInputs,
} from './draft-card-initial';

describe('draft-card-initial', () => {
  it('restores frozen product and order draft fields when present', () => {
    const productDraft: ProductDraft = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      name: 'Original Name',
      description: 'Original Desc',
      price: 1000,
      stockQuantity: 3,
      manageStock: true,
      lowStockThreshold: 1,
      condition: 'new',
      status: 'draft',
      currency: 'NGN',
      hasPhotoAttached: false,
      trackingMode: 'count',
    };
    expect(
      resolveInitialProductDraft(productDraft, {
        name: 'Frozen Name',
        price: 2500,
        stockQuantity: 9,
        description: 'Frozen Desc',
        status: 'active',
      })
    ).toEqual({
      name: 'Frozen Name',
      priceText: '2500',
      stockText: '9',
      description: 'Frozen Desc',
      status: 'active',
    });

    const orderDraft: ManualOrderDraft = {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      customerName: 'Ada',
      currency: 'NGN',
      paymentStatus: 'unpaid',
      discountAmount: 0,
      shippingFee: 0,
      taxAmount: 0,
      items: [{ name: 'Item', quantity: 1, price: 5000 }],
    };
    expect(
      resolveInitialOrderDraft(orderDraft, {
        customerName: 'Tunde',
        customerPhone: '08012345678',
        paymentStatus: 'partially_paid',
        partialAmount: 2000,
        notes: 'Deliver Friday',
      })
    ).toEqual({
      customerName: 'Tunde',
      customerPhone: '08012345678',
      paymentStatus: 'partially_paid',
      partialAmountText: '2000',
      notes: 'Deliver Friday',
    });
  });

  it('validates product draft inputs strictly', () => {
    expect(validateProductDraftInputs('Phone', '12000', '4')).toEqual({
      price: 12000,
      stockQuantity: 4,
    });
    expect(validateProductDraftInputs('', '12000', '4')).toBeNull();
    expect(validateProductDraftInputs('Phone', '-1', '4')).toBeNull();
    expect(validateProductDraftInputs('Phone', '12000', '4.5')).toBeNull();
  });
});
