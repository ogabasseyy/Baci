import { formatVariantAxisLabel } from './critical-variant-selector-options';

/**
 * Why the critical buy box cannot add to cart right now. The shopper
 * always sees this reason next to the button: a blocked button that
 * looks ready and says nothing reads as "Add to cart is broken".
 */
export type CriticalAddToCartBlocker =
  | { kind: 'resolving-selection'; axes: string[]; message: string }
  | { kind: 'missing-selection'; axes: string[]; message: string }
  | { kind: 'unconfirmed-selection'; axes: string[]; message: string }
  | { kind: 'offer-missing'; axes: string[]; message: string }
  | { kind: 'out-of-stock'; axes: string[]; message: string }
  | { kind: 'unavailable'; axes: string[]; message: string };

interface ResolveCriticalAddToCartBlockerInput {
  canAddToCart: boolean;
  maxQuantity: number | null;
  /** Visible option groups the shopper has not chosen from yet. */
  missingAxes: string[];
  /**
   * Required option groups the page does not show that are still
   * unresolved. Any visible choice resolves them, so the shopper is
   * pointed back at the visible groups.
   */
  missingHiddenAxes?: string[];
  /** True until the streamed query synchronizer delivers URL offer/variant params. */
  querySelectionPending?: boolean;
  /** True while the storefront cart provider is waiting for tenant binding. */
  tenantBindingPending?: boolean;
  /** Option groups the page shows, in display order. */
  visibleAxes?: string[];
  routeOfferMissingActive: boolean;
}

function joinAxisLabels(axes: string[]) {
  const labels = axes.map((axis) => formatVariantAxisLabel(axis).toLowerCase());
  if (labels.length <= 1) {
    return labels[0] ?? 'option';
  }

  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

export function resolveCriticalAddToCartBlocker({
  canAddToCart,
  maxQuantity,
  missingAxes,
  missingHiddenAxes = [],
  querySelectionPending = false,
  routeOfferMissingActive,
  tenantBindingPending = false,
  visibleAxes = [],
}: ResolveCriticalAddToCartBlockerInput): CriticalAddToCartBlocker | null {
  if (canAddToCart) {
    return null;
  }

  if (querySelectionPending) {
    return {
      kind: 'resolving-selection',
      axes: [],
      message: 'Confirming selected option availability...',
    };
  }

  if (routeOfferMissingActive) {
    // Only point at the condition choice when the page shows one.
    const canChooseCondition = visibleAxes.includes('condition');
    return {
      kind: 'offer-missing',
      axes: canChooseCondition ? ['condition'] : [],
      message: canChooseCondition
        ? 'Choose a condition to add this to your cart.'
        : 'This offer is no longer available.',
    };
  }

  if (missingAxes.length > 0) {
    return {
      kind: 'missing-selection',
      axes: missingAxes,
      message: `Choose a ${joinAxisLabels(missingAxes)} to add this to your cart.`,
    };
  }

  if (missingHiddenAxes.length > 0 && visibleAxes.length > 0) {
    return {
      kind: 'unconfirmed-selection',
      axes: visibleAxes,
      message: 'Tap your options to confirm the exact version.',
    };
  }

  if (maxQuantity === 0) {
    return {
      kind: 'out-of-stock',
      axes: [],
      message: 'This item is out of stock right now.',
    };
  }

  if (tenantBindingPending) {
    return {
      kind: 'resolving-selection',
      axes: [],
      message: 'Preparing your cart...',
    };
  }

  return {
    kind: 'unavailable',
    axes: [],
    message:
      'This combination is not available. Choose another option.',
  };
}
