import { verifiedCartReceipt } from '@/hooks/cart/cart-types';
import type { Option } from './direct-option';
import { attribute } from './direct-option-attribute';

export function toCartSelection(v: Option, onConfirmed?: () => void) {
  return {
    ...(onConfirmed ? {[verifiedCartReceipt]:onConfirmed} : {}),
    variantId: v.id,
    verifiedVariant: true,
    variantAttributes: v.attributes,
    color: attribute(v, 'color'),
    storage: attribute(v, 'storage'),
    condition: v.condition,
  };
}
