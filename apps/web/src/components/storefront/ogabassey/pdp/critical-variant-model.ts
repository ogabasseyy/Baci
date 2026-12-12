import {
  getVariantAxesWithMultipleOptions,
  normalizeCriticalVariantProduct,
} from './critical-commerce-selection';
import type { OgabasseyPdpCriticalCommerceProviderProps } from './critical-commerce-state-context.client';
import { getRenderableCriticalVariantAxes } from './critical-variant-selector-options';

type ProductInput = OgabasseyPdpCriticalCommerceProviderProps['cartProduct'];
type AxisOptions = Record<string, string[]>;
function buildVariantModel(
  cartProduct: ProductInput,
  variantAxes: string[],
  variantAxisOptions: AxisOptions
) {
  const selectionCartProduct = normalizeCriticalVariantProduct(
    cartProduct,
    variantAxisOptions
  );
  const variants = selectionCartProduct.variants || [];
  const renderableVariantAxes = getRenderableCriticalVariantAxes(
    variantAxes,
    variants,
    variantAxisOptions
  );
  const requiredVariantAxes = getVariantAxesWithMultipleOptions(variants);
  const hiddenRequiredVariantAxes = requiredVariantAxes.filter(
    (axis) => !renderableVariantAxes.includes(axis)
  );
  return {
    selectionCartProduct,
    variants,
    renderableVariantAxes,
    requiredVariantAxes,
    hiddenRequiredVariantAxes,
  };
}

// Cart hydration and query updates share the same immutable product props.
// Keep only the latest axis configuration per product object, never by SKU ID.
const models = new WeakMap<
  ProductInput,
  {
    axes: string[];
    options: AxisOptions;
    model: ReturnType<typeof buildVariantModel>;
  }
>();

export function getVariantModel(
  product: ProductInput,
  axes: string[],
  options: AxisOptions
) {
  const entry = models.get(product);
  if (entry?.axes === axes && entry.options === options) return entry.model;
  const model = buildVariantModel(product, axes, options);
  models.set(product, { axes, options, model });
  return model;
}
