import type {
  OxygenProviderContext,
  OxygenRuntimeAction,
} from '@/schemas/oxygen-runtime';

const FRICTION_ACTIONS = new Set<OxygenRuntimeAction['action']>([
  'validate_customer',
  'refresh_kyc',
  'selfie_link',
  'refresh_eligibility',
  'validate_nin',
  'book',
  'approve_booking',
  'refresh_payment_setup',
]);

/** Logs non-PII workflow state after key friction-point actions succeed. */
export function logOxygenActionOutcome(
  action: OxygenRuntimeAction['action'],
  workflowId: string,
  snapshot: Pick<OxygenProviderContext, 'stage' | 'state'>
): void {
  if (!FRICTION_ACTIONS.has(action)) return;
  const { state } = snapshot;
  console.info('oxygen_workflow_action_outcome', {
    action,
    workflowId,
    stage: snapshot.stage,
    hasSelfieUrl: Boolean(state.selfieUrl),
    ...(state.eligible !== undefined ? { eligible: state.eligible } : {}),
    ...(state.eligibilityStatus
      ? { eligibilityStatus: state.eligibilityStatus }
      : {}),
    ...(state.eligibilityProgress
      ? { eligibilityProgress: state.eligibilityProgress }
      : {}),
    ...(state.eligibilityFailureReason
      ? { eligibilityFailureReason: state.eligibilityFailureReason }
      : {}),
    ...(state.kyc
      ? {
          kyc: {
            bvn: state.kyc.bvn_status,
            nin: state.kyc.nin_status,
            phone: state.kyc.phone_status,
            selfie: state.kyc.selfie_status,
            bank: state.kyc.bank_status,
            address: state.kyc.address_status,
          },
        }
      : {}),
  });
}
