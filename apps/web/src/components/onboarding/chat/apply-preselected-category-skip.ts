import type {
  OnboardingChatData,
  TransitionResult,
} from '@baci/shared/onboarding-chat';

/**
 * Skips the `business_type` prompt when a valid category was pre-selected via
 * `/onboarding?category=...`, taking the merchant straight to naming their store.
 */
export function applyPreselectedCategorySkip(
  result: TransitionResult,
  data: OnboardingChatData,
  categoryLabel: string | null
): TransitionResult {
  if (
    result.nextStep !== 'business_type' ||
    !data.businessType ||
    !categoryLabel
  ) {
    return result;
  }
  const hasPrefilledName = data.businessName.trim().length >= 2;
  const messages = result.messages ? [...result.messages] : [];
  if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
    messages[messages.length - 1] = {
      ...messages[messages.length - 1],
      text: hasPrefilledName
        ? `Great! I've set up your ${categoryLabel} store preview for ${data.businessName.trim()}. Would you like to add a logo or generate one with AI?`
        : `Great! What would you like to name your ${categoryLabel} store?`,
    };
  }
  return {
    ...result,
    nextStep: hasPrefilledName ? 'logo' : 'business_name',
    messages,
  };
}
