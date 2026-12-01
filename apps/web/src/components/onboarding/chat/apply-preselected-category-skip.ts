import type {
  OnboardingChatData,
  TransitionResult,
} from '@baci/shared/onboarding-chat';

/**
 * Skips redundant onboarding prompts when category and/or store name were
 * already prefilled via `/onboarding?...` entry parameters.
 */
export function applyPreselectedCategorySkip(
  result: TransitionResult,
  data: OnboardingChatData,
  categoryLabel: string | null
): TransitionResult {
  const trimmedName = data.businessName.trim();
  const hasPrefilledName = trimmedName.length >= 2;

  if (
    result.nextStep === 'business_type' &&
    data.businessType &&
    categoryLabel
  ) {
    const messages = result.messages ? [...result.messages] : [];
    if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
      messages[messages.length - 1] = {
        ...messages[messages.length - 1],
        text: hasPrefilledName
          ? `Great! I've set up your ${categoryLabel} store preview for ${trimmedName}. Would you like to add a logo or generate one with AI?`
          : `Great! What would you like to name your ${categoryLabel} store?`,
      };
    }
    return {
      ...result,
      nextStep: hasPrefilledName ? 'logo' : 'business_name',
      messages,
    };
  }

  const selectedCategoryInTransition = Boolean(
    result.nextData?.businessType || result.nextData?.otherBusinessType
  );
  if (
    result.nextStep === 'business_name' &&
    !result.returnToSummary &&
    hasPrefilledName &&
    selectedCategoryInTransition
  ) {
    const messages = result.messages ? [...result.messages] : [];
    if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
      messages[messages.length - 1] = {
        ...messages[messages.length - 1],
        text: `Great! I've set up your store preview for ${trimmedName}. Would you like to add a logo or generate one with AI?`,
      };
    }
    return {
      ...result,
      nextStep: 'logo',
      messages,
    };
  }

  return result;
}
