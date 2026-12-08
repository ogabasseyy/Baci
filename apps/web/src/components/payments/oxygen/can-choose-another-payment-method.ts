import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

const preBookingExitStages = new Set([
  'application_required',
  'eligibility_required',
  'kyc_required',
  'plan_required',
]);

export function canChooseAnotherOxygenPaymentMethod(
  snapshot: OxygenRuntimeSnapshot | null | undefined
): boolean {
  return Boolean(
    snapshot &&
      preBookingExitStages.has(snapshot.stage) &&
      !snapshot.pending &&
      !snapshot.state.bookingReference
  );
}
