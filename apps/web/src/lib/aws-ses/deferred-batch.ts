import type { DispatchCampaignResult } from './campaign-tenant';

export function deferredBatch(
  campaignId: string,
  remainingEligible: number
): DispatchCampaignResult {
  return {
    mode: 'batch',
    campaignId,
    attempted: 0,
    sent: 0,
    failed: 0,
    remainingEligible,
    status: 'sending',
    quotaReached: true,
  };
}
