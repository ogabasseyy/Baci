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
  const messages = result.messages ? [...result.messages] : [];
  if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
    messages[messages.length - 1] = {
      ...messages[messages.length - 1],
      text: `Great! What would you like to name your ${categoryLabel} store?`,
    };
  }
  return {
    ...result,
    nextStep: 'business_name',
    messages,
  };
}
