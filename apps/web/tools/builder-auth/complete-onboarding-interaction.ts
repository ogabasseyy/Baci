import type { IncomingMessage, ServerResponse } from 'node:http';
import type Provider from 'oidc-provider';
import { builderInteractionMerchantId } from '../../src/schemas/builder-interaction-merchant-id.ts';
import type { createInteractionGrantFinalizer } from './interaction-grant.ts';
import type { PendingInteraction } from './interaction-state.ts';
import { getOwnedMerchant } from './owned-merchant.ts';
import type { ReadEnrolledPilotTarget } from './pilot-policy.ts';

export async function completeOnboardingInteraction(
  req: IncomingMessage,
  res: ServerResponse,
  details: Awaited<ReturnType<Provider['interactionDetails']>>,
  pending: PendingInteraction,
  clientId: string,
  onboardingScope: string | undefined,
  deps: {
    supabase: { url: string; anonKey: string; fetchImpl?: typeof fetch };
    readEnrolledTarget?: ReadEnrolledPilotTarget;
    verifyApprovedOnboarding?: (input: {
      subject: string;
      accessToken: string;
      state: string;
      clientId: string;
    }) => Promise<string | null>;
  },
  finishConsent: ReturnType<
    typeof createInteractionGrantFinalizer
  >['finishConsent']
) {
  if (
    req.method !== 'GET' ||
    !deps.verifyApprovedOnboarding ||
    !onboardingScope ||
    pending.onboardingScope !== onboardingScope ||
    pending.onboardingClientId !== clientId ||
    !pending.onboardingState ||
    !pending.subject ||
    !pending.tokens
  )
    throw new Error('Reconnect Baci to continue.');

  const approvedMerchantId = await deps.verifyApprovedOnboarding({
    subject: pending.subject,
    accessToken: pending.tokens.accessToken,
    state: pending.onboardingState,
    clientId,
  });
  const enrolled =
    approvedMerchantId !== null
      ? null
      : await deps.readEnrolledTarget?.(pending.subject);
  const merchantId = builderInteractionMerchantId.safeParse(
    approvedMerchantId ??
      (enrolled?.actorUserId === pending.subject ? enrolled.merchantId : null)
  ).data;
  if (
    !merchantId ||
    (await getOwnedMerchant(
      deps.supabase,
      pending.tokens.accessToken,
      pending.subject,
      merchantId
    )) !== merchantId
  )
    throw new Error('Reconnect Baci to continue.');

  await finishConsent(req, res, details, pending.subject, pending.tokens, {
    scopes: ['storefront.read', 'storefront.write'],
    allowedMerchantIds: [merchantId],
    allowCreateStore: false,
  });
}
