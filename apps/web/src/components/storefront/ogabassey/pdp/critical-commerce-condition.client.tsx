'use client';

import {
  formatProductConditionDisplayLabel,
  type ProductConditionLabelPreset,
  sortCanonicalProductConditionsByPreference,
} from '@baci/shared/lib';
import { useOptionalOgabasseyPdpCriticalCommerce } from './critical-commerce-state-context.client';
import { getVariantAxisOptions } from './critical-variant-selector-options';

function formatCriticalCondition(
  condition: string | null | undefined,
  conditionPreset: ProductConditionLabelPreset
) {
  return formatProductConditionDisplayLabel(condition, conditionPreset) || null;
}

function getCriticalMixedConditionLabel(
  conditions: string[],
  conditionPreset: ProductConditionLabelPreset
) {
  const sortedConditions =
    sortCanonicalProductConditionsByPreference(conditions);

  if (sortedConditions.length <= 1) {
    return null;
  }

  if (
    sortedConditions.length === 2 &&
    sortedConditions.includes('new') &&
    sortedConditions.includes('used')
  ) {
    return conditionPreset === 'nigerian_electronics'
      ? 'Brand New & Tested UK Used'
      : 'New & Used';
  }

  return 'Multiple Conditions';
}

export function OgabasseyPdpCriticalConditionBadge({
  fallbackCondition,
  conditionPreset = 'nigerian_electronics',
}: {
  fallbackCondition?: string | null;
  conditionPreset?: ProductConditionLabelPreset;
}) {
  const commerceState = useOptionalOgabasseyPdpCriticalCommerce();
  const conditionOptions = commerceState
    ? getVariantAxisOptions(
        commerceState.variants,
        'condition',
        commerceState.variantAxisOptions
      )
    : [];
  const condition =
    getCriticalMixedConditionLabel(conditionOptions, conditionPreset) ||
    formatCriticalCondition(
      commerceState?.productForCart.condition ?? fallbackCondition,
      conditionPreset
    );

  if (!condition) {
    return null;
  }

  return <span data-ogabassey-pdp-condition>{condition}</span>;
}

export function OgabasseyPdpCriticalCommerceConditionFact({
  fallbackCondition,
  conditionPreset = 'nigerian_electronics',
}: {
  fallbackCondition?: string | null;
  conditionPreset?: ProductConditionLabelPreset;
}) {
  const commerceState = useOptionalOgabasseyPdpCriticalCommerce();
  const condition = formatCriticalCondition(
    commerceState?.productForCart.condition ?? fallbackCondition,
    conditionPreset
  );

  if (!condition) {
    return null;
  }

  return (
    <p data-ogabassey-pdp-commerce-fact>
      <span>Condition</span>
      <strong>{condition}</strong>
    </p>
  );
}
