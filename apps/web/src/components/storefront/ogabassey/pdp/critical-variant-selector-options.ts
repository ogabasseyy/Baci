import {
  canonicalizeCommerceVariantAxis,
  normalizeCommerceVariantOption,
} from '@baci/shared/lib/commerce-variant-axis';
import {
  formatCanonicalProductConditionLabel,
  normalizeCanonicalProductCondition,
} from '@baci/shared/lib/product-condition';
import { getAvailableOptionsForAxis } from '@/components/storefront/ogabassey/variant-attributes';
import { isRenderableVariantAxis } from '@/lib/storefront-specs/non-renderable-variant-axes';
import type { CriticalCartVariantInput } from './critical-cart-product';

export function formatVariantAxisLabel(axis: string) {
  const labels: Record<string, string> = {
    color: 'Color',
    condition: 'Condition',
    connectivity: 'Connectivity',
    graphics: 'GPU',
    gpu: 'GPU',
    platform: 'Platform',
    processor: 'Processor',
    ram: 'RAM',
    sim_type: 'SIM Type',
    storage: 'Storage',
  };

  return (
    labels[axis] ||
    `${axis.charAt(0).toUpperCase()}${axis.slice(1).replace(/_/g, ' ')}`
  );
}

export function formatVariantOptionLabel(axis: string, value: string) {
  if (axis === 'condition') {
    return formatCanonicalProductConditionLabel(value) || value;
  }

  return value;
}

// The picker, condition badge and fixed facts share one immutable React
// variant list. Index it once, keeping merchant fallback options per call.
type AxisIndex = Map<string, Set<string>>;
const optionsByVariants = new WeakMap<CriticalCartVariantInput[], AxisIndex>();

function indexVariantOptions(variants: CriticalCartVariantInput[]) {
  const cached = optionsByVariants.get(variants);
  if (cached) return cached;

  const index: AxisIndex = new Map();
  for (const variant of variants) {
    // Preserve last valid alias per SKU (e.g. both colour and color).
    const values = new Map<string, string>();
    const condition = normalizeCanonicalProductCondition(variant.condition);
    if (condition) values.set('condition', condition);
    for (const [key, raw] of Object.entries(variant.attributes || {})) {
      const axis = canonicalizeCommerceVariantAxis(key);
      if (!axis || axis === 'condition') continue;
      const option = normalizeCommerceVariantOption(axis, raw);
      if (option) values.set(axis, option);
    }
    for (const [axis, value] of values) {
      const options = index.get(axis);
      if (options) options.add(value);
      else index.set(axis, new Set([value]));
    }
  }
  optionsByVariants.set(variants, index);
  return index;
}

export function getVariantAxisOptions(
  variants: CriticalCartVariantInput[] | undefined,
  axis: string,
  fallbackAxisOptions: Record<string, string[]> = {}
) {
  const normalizedAxis = canonicalizeCommerceVariantAxis(axis);
  if (!normalizedAxis) {
    return [];
  }

  if (variants?.length) {
    const indexed = indexVariantOptions(variants).get(normalizedAxis);
    if (indexed) return Array.from(indexed);
  }

  const options = new Set<string>();
  for (const [fallbackAxis, values] of Object.entries(fallbackAxisOptions)) {
    if (canonicalizeCommerceVariantAxis(fallbackAxis) !== normalizedAxis) {
      continue;
    }

    for (const fallbackValue of values) {
      const normalizedValue =
        normalizedAxis === 'condition'
          ? normalizeCanonicalProductCondition(fallbackValue)
          : normalizeCommerceVariantOption(normalizedAxis, fallbackValue);
      if (normalizedValue) {
        options.add(normalizedValue);
      }
    }
  }

  return options.size === 1 ? Array.from(options) : [];
}

function isRenderableCriticalVariantAxis(
  axis: string,
  variants: CriticalCartVariantInput[] | undefined,
  fallbackAxisOptions: Record<string, string[]> = {}
) {
  const options = getVariantAxisOptions(variants, axis, fallbackAxisOptions);
  // Colour is a SKU choice here: this panel has no separate swatch picker.
  return axis === 'color'
    ? options.length > 1
    : isRenderableVariantAxis(axis, options.length);
}

export function getRenderableCriticalVariantAxes(
  axes: string[],
  variants: CriticalCartVariantInput[] | undefined,
  fallbackAxisOptions: Record<string, string[]> = {}
) {
  return Array.from(
    new Set(
      [
        ...axes,
        ...((variants || []).some((variant) =>
          Object.keys(variant.attributes || {}).some(
            (axis) => canonicalizeCommerceVariantAxis(axis) === 'color'
          )
        )
          ? ['color']
          : []),
      ]
        .map((axis) => canonicalizeCommerceVariantAxis(axis))
        .filter((axis): axis is string => Boolean(axis))
    )
  ).filter((axis) =>
    isRenderableCriticalVariantAxis(axis, variants, fallbackAxisOptions)
  );
}

export function getAvailableCriticalVariantOptions(
  axis: string,
  variants: CriticalCartVariantInput[] | undefined,
  explicitSelectedAttributes: Record<string, string>,
  fallbackAxisOptions: Record<string, string[]> = {}
) {
  const constraintSelections = Object.fromEntries(
    Object.entries(explicitSelectedAttributes).flatMap(([entryAxis, value]) => {
      const normalizedAxis = canonicalizeCommerceVariantAxis(entryAxis);
      if (!normalizedAxis) {
        return [];
      }

      const normalizedValue =
        normalizedAxis === 'condition'
          ? normalizeCanonicalProductCondition(value)
          : normalizeCommerceVariantOption(normalizedAxis, value);
      return normalizedValue ? [[normalizedAxis, normalizedValue]] : [];
    })
  );
  const options = getAvailableOptionsForAxis(
    axis,
    variants,
    constraintSelections
  );

  if (options.length > 0) {
    return options;
  }

  const variantBackedOptions = getVariantAxisOptions(variants, axis);
  if (variantBackedOptions.length > 0) {
    return [];
  }

  return getVariantAxisOptions(variants, axis, fallbackAxisOptions);
}
