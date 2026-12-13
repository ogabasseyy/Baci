'use client';

import { canonicalizeCommerceVariantAxis } from '@baci/shared/lib/commerce-variant-axis';
import { resolveProductColorSwatchHex } from '@/components/storefront/ogabassey/components/resolve-product-color-swatch';
import type { CriticalCartVariantInput } from './critical-cart-product';
import {
  formatVariantAxisLabel,
  formatVariantOptionLabel,
  getVariantAxisOptions,
} from './critical-variant-selector-options';

// Capture before React's document listener can swallow a click on a dehydrated
// boundary. Only this picker's buttons are eligible. No merchant data is inlined.
const captureEarlyChoices = `(() => {
  const picker = document.currentScript.parentElement;
  const choices = [];
  function capture(event) {
    if (!picker.isConnected) return picker.takeChoices();
    if (!picker.contains(event.target)) return;
    const button = event.target.closest('button[data-ogabassey-pdp-commerce-variant-option]');
    if (!button) return;
    event.stopPropagation();
    choices.push(button);
  }
  window.addEventListener('click', capture, true);
  picker.takeChoices = () => {
    window.removeEventListener('click', capture, true);
    delete picker.takeChoices;
    return choices;
  };
})();`;

function attachPicker(picker: (HTMLDivElement & {
  takeChoices?: () => HTMLButtonElement[];
}) | null) {
  const choices = picker?.takeChoices?.();
  if (!picker || !choices?.length) return;

  // Finish the hydration commit before dispatching through the normal handlers.
  // Separate microtasks allow each selection to see the previous state update.
  function replay() {
    const button = choices?.shift();
    if (button?.isConnected && picker?.contains(button)) button.click();
    if (choices?.length) queueMicrotask(replay);
  }
  queueMicrotask(replay);
}

interface OgabasseyPdpCriticalVariantSelectorsProps {
  onAttributeSelection: (axis: string, value: string) => void;
  renderableVariantAxes: string[];
  selectedAttributes: Record<string, string>;
  variantAxisOptions?: Record<string, string[]>;
  variants: CriticalCartVariantInput[] | undefined;
}

function findExplicitColorHex(
  variants: CriticalCartVariantInput[] | undefined,
  colorValue: string
): string | undefined {
  const normalizedTarget = colorValue.trim().toLowerCase();
  for (const variant of variants || []) {
    const attrs = variant.attributes;
    if (!attrs) continue;
    const variantColor = (attrs.color ?? attrs.colour)?.trim().toLowerCase();
    if (variantColor === normalizedTarget) {
      return attrs.color_hex ?? attrs.colorHex;
    }
  }
  return undefined;
}

export function OgabasseyPdpCriticalVariantSelectors({
  onAttributeSelection,
  renderableVariantAxes,
  selectedAttributes,
  variantAxisOptions = {},
  variants,
}: OgabasseyPdpCriticalVariantSelectorsProps) {
  if (renderableVariantAxes.length === 0) {
    return null;
  }

  return (
    <div data-ogabassey-pdp-commerce-variant-picker ref={attachPicker}>
      <script>{captureEarlyChoices}</script>
      {renderableVariantAxes.length > 0 ? (
        <div data-ogabassey-pdp-commerce-variant-selectors>
          {renderableVariantAxes.map((axis) => {
            const label = formatVariantAxisLabel(axis);
            const options = getVariantAxisOptions(
              variants,
              axis,
              variantAxisOptions
            );
            const selectedOptionLabel = selectedAttributes[axis]
              ? formatVariantOptionLabel(axis, selectedAttributes[axis])
              : `Select ${label.toLowerCase()}`;

            return (
              <div
                data-axis={axis}
                data-ogabassey-pdp-commerce-variant-axis
                key={axis}
              >
                <p data-ogabassey-pdp-commerce-variant-label>
                  {label}:{' '}
                  <strong>{selectedOptionLabel}</strong>
                </p>
                <div data-ogabassey-pdp-commerce-variant-options>
                  {options.map((value) => {
                    const isSelected = selectedAttributes[axis] === value;
                    const optionLabel = formatVariantOptionLabel(axis, value);
                    const isColorAxis =
                      canonicalizeCommerceVariantAxis(axis) === 'color';
                    const swatchHex = isColorAxis
                      ? resolveProductColorSwatchHex(
                          optionLabel,
                          findExplicitColorHex(variants, value)
                        )
                      : null;

                    return (
                      <button
                        aria-label={`Select ${optionLabel} ${label.toLowerCase()}`}
                        aria-pressed={isSelected}
                        data-ogabassey-pdp-commerce-variant-option
                        data-selected={isSelected ? 'true' : undefined}
                        key={value}
                        onClick={() => onAttributeSelection(axis, value)}
                        type="button"
                      >
                        {swatchHex && (
                          <span
                            aria-hidden="true"
                            data-ogabassey-pdp-color-swatch
                            style={{ backgroundColor: swatchHex }}
                          />
                        )}
                        {optionLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
