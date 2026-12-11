'use client';
import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenBookedPlanReview } from './OxygenBookedPlanReview';
import {
  type OxygenCheckoutProduct,
  OxygenProductSummary,
} from './OxygenProductSummary';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import { canRefreshSavedOxygenOffers } from './oxygen-offer-refresh';

export function OxygenBookedPlanReviewSection({
  snapshot,
  products,
  currency,
  error,
  activeLoanError,
  existingBvnError,
  errorAction,
  safeSelfieRetry,
  merchantSlug,
  busy,
  disabled,
  acceptanceBusy,
  acceptanceError,
  submit,
  refresh,
  chooseAnotherPaymentMethod,
  onAcceptPlan,
}: {
  snapshot: OxygenRuntimeSnapshot;
  products?: OxygenCheckoutProduct[];
  currency?: string;
  error: string;
  activeLoanError: boolean;
  existingBvnError: boolean;
  errorAction: OxygenRuntimeAction['action'] | null;
  safeSelfieRetry: boolean;
  merchantSlug?: string;
  busy: boolean;
  disabled: boolean;
  acceptanceBusy: boolean;
  acceptanceError: string;
  submit: (action: OxygenRuntimeAction) => Promise<boolean>;
  refresh: () => Promise<void>;
  chooseAnotherPaymentMethod?: () => void;
  onAcceptPlan: (reference: string) => void;
}) {
  const s = snapshot.state;
  if (!s?.bookingReference) return null;

  return (
    <section
      className="space-y-5 p-6 pt-0"
      aria-label="Oxygen finance application"
    >
      {products && (
        <OxygenProductSummary products={products} currency={currency} />
      )}
      {(error || activeLoanError) && (
        <OxygenWorkflowError
          snapshot={snapshot}
          activeLoan={activeLoanError}
          existingBvn={existingBvnError}
          action={errorAction}
          safeSelfieRetry={safeSelfieRetry}
          error={error}
          merchantSlug={merchantSlug}
          busy={busy}
          submit={submit}
          refresh={refresh}
          onChooseAnotherPaymentMethod={chooseAnotherPaymentMethod}
        />
      )}
      {acceptanceError && <p role="alert">{acceptanceError}</p>}
      <OxygenBookedPlanReview
        key={s.bookingReference}
        workflowId={snapshot.workflowId}
        state={s}
        busy={disabled || acceptanceBusy}
        cancelUnavailablePlan={() => submit({ action: 'cancel_booking' })}
        refreshOffers={
          canRefreshSavedOxygenOffers(snapshot)
            ? () => submit({ action: 'refresh_eligibility' })
            : undefined
        }
        onAccept={onAcceptPlan}
      />
    </section>
  );
}
