'use client';

import {
  type AssurancePlanId,
  getAssurancePlanOptionsForItem,
} from '@baci/shared/insurance';
import { ShieldCheck } from 'lucide-react';
import { useRef, useState } from 'react';

interface CartAssuranceRowProps {
  hasAssurance?: boolean;
  assuranceCost: number;
  assuranceRateLabel?: string;
  cartItemId: string;
  unitPrice?: number;
  quantity?: number;
  isLaptop?: boolean;
  selectedPlanId?: AssurancePlanId;
  onToggle?: (cartItemId: string) => void;
  onSelectPlan?: (cartItemId: string, planId: AssurancePlanId) => void;
}

/**
 * Per-line Assurance opt-in row: toggle, optional 2-plan selector
 * (Fixed-Tier Screen Saver vs 5% Full Value Cover), and opt-out disclosure.
 */
export function CartAssuranceRow({
  hasAssurance,
  assuranceCost,
  assuranceRateLabel = '5%',
  cartItemId,
  unitPrice,
  quantity = 1,
  isLaptop = false,
  selectedPlanId,
  onToggle,
  onSelectPlan,
}: CartAssuranceRowProps) {
  const checkboxRef = useRef<HTMLInputElement>(null);
  const [removedByShopper, setRemovedByShopper] = useState(false);
  const handleToggle = () => {
    if (!onToggle) return;
    setRemovedByShopper(Boolean(hasAssurance));
    onToggle(cartItemId);
  };

  const showRemovalNotice = removedByShopper && !hasAssurance;
  const planOptions =
    typeof unitPrice === 'number' && unitPrice > 0
      ? getAssurancePlanOptionsForItem({ unitPrice, isLaptop })
      : [];
  const showPlanSelector =
    Boolean(hasAssurance) && planOptions.length > 1 && Boolean(onSelectPlan);
  const activePlan = selectedPlanId
    ? planOptions.find((option) => option.planId === selectedPlanId)
    : planOptions.find((option) => option.kind === 'full_value');
  const safeQty = Math.max(quantity, 1);

  return (
    // The width cap sits on this wrapper (the flex child of the extras row).
    // On the label it resolved against a shrink-to-fit box and squeezed the copy.
    // The removal message and 2-plan selector expand to the full row.
    <div
      data-testid="cart-assurance-row"
      className={showRemovalNotice || showPlanSelector ? 'w-full' : 'max-w-[70%]'}
    >
      <label className="flex items-start gap-2 cursor-pointer select-none group active:opacity-70">
        <span className="relative flex items-center mt-0.5 shrink-0">
          <input
            ref={checkboxRef}
            type="checkbox"
            checked={hasAssurance || false}
            onChange={handleToggle}
            className="peer sr-only"
          />
          <span className="block w-7 h-4 bg-store-background-text/20 peer-focus:outline-hidden peer-focus:ring-2 peer-focus:ring-store-primary rounded-full peer peer-checked:after:translate-x-3 peer-checked:after:border-store-primary-text after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-store-background after:border-store-border after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-store-primary" />
        </span>
        <span className="flex-1 min-w-0 flex flex-col">
          <span className="text-[11px] font-bold text-store-background-text flex items-center gap-1 whitespace-nowrap">
            <ShieldCheck size={12} className="text-store-primary shrink-0" />
            Ogabassey Assurance
          </span>
          <span className="block text-[10px] text-store-background-text/65 leading-tight mt-0.5 whitespace-nowrap">
            {hasAssurance ? (
              <>
                <span className="font-medium text-store-background-text">
                  {activePlan && showPlanSelector
                    ? activePlan.name
                    : 'Screen & Liquid Damage'}
                </span>
                <span className="ml-1 text-store-primary font-semibold">
                  +₦{assuranceCost.toLocaleString('en-NG')}
                </span>
                <span className="block text-[10px] text-store-background-text/60 whitespace-normal">
                  Optional · included in total · uncheck to remove
                </span>
              </>
            ) : (
              `Device Protection (+${assuranceRateLabel})`
            )}
          </span>
        </span>
      </label>

      {showPlanSelector && (
        <div
          role="radiogroup"
          aria-label="Assurance plan"
          className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5"
        >
          {planOptions.map((option) => {
            const isSelected = activePlan?.planId === option.planId;
            const totalFee = option.feePerUnit * safeQty;
            const totalSavings = option.savingsVsFullValueNgn * safeQty;
            return (
              <button
                key={option.planId}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onSelectPlan?.(cartItemId, option.planId)}
                className={`text-left rounded-lg border px-2.5 py-2 transition-colors ${
                  isSelected
                    ? 'border-store-primary bg-store-primary/10'
                    : 'border-store-border bg-store-background hover:border-store-primary/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-store-background-text truncate">
                    {option.name}
                  </span>
                  {option.recommended && (
                    <span className="shrink-0 rounded-full bg-store-primary px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-store-primary-text">
                      Recommended
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-1">
                  <span className="text-[11px] font-semibold text-store-primary">
                    +₦{totalFee.toLocaleString('en-NG')}
                  </span>
                  <span className="text-[10px] text-store-background-text/65 truncate">
                    {option.shortLabel}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] text-store-background-text/65 leading-snug">
                  {totalSavings > 0
                    ? `Save ₦${totalSavings.toLocaleString('en-NG')} · ${option.summary}`
                    : option.summary}
                </p>
              </button>
            );
          })}
        </div>
      )}

      <div role="status" className="text-xs text-store-background-text/70">
        {showRemovalNotice && (
          <p className="mt-2">
            This item won’t include screen and liquid damage protection.
          </p>
        )}
      </div>
      {showRemovalNotice && (
        <div className="space-y-1 text-xs text-store-background-text/70">
          <p>A little extra care? You can always add a screen protector 🙂</p>
          <button
            type="button"
            onClick={() => {
              handleToggle();
              checkboxRef.current?.focus();
            }}
            className="text-store-primary underline underline-offset-2 py-2"
          >
            Add Assurance back
          </button>
        </div>
      )}
    </div>
  );
}
