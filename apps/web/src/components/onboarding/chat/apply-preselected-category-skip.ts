import {
  type OnboardingChatData,
  slugifyBusinessName,
  type TransitionResult,
} from '@baci/shared/onboarding-chat';

/**
 * Skips the `business_type` prompt when a valid category was pre-selected via
 * `/onboarding?category=...`, and skips `business_name` when a store name was
 * pre-entered via `/onboarding?name=...` (only before a name is set on the draft).
 */
export function applyPreselectedCategorySkip(
  result: TransitionResult,
  data: OnboardingChatData,
  categoryLabel: string | null,
  preselectedStoreName?: string | null
): TransitionResult {
  let current = result;

  if (
    current.nextStep === 'business_type' &&
    data.businessType &&
    categoryLabel
  ) {
    const messages = current.messages ? [...current.messages] : [];
    if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
      messages[messages.length - 1] = {
        ...messages[messages.length - 1],
        text: `Great! What would you like to name your ${categoryLabel} store?`,
      };
    }
    current = {
      ...current,
      nextStep: 'business_name',
      messages,
    };
  }

  if (
    current.nextStep === 'business_name' &&
    preselectedStoreName &&
    !data.businessName
  ) {
    const generatedSlug =
      slugifyBusinessName(preselectedStoreName) || 'my-store';
    const messages = current.messages ? [...current.messages] : [];
    if (messages.length > 0 && messages.at(-1)?.role === 'assistant') {
      messages[messages.length - 1] = {
        ...messages[messages.length - 1],
        text: `Great! We'll use "${preselectedStoreName}" for your store name. Do you have a logo for your store? You can upload one now.`,
      };
    }
    return {
      ...current,
      nextData: {
        ...current.nextData,
        businessName: preselectedStoreName,
        slug: generatedSlug,
        slugIsCustom: false,
      },
      nextStep: 'logo',
      messages,
    };
  }

  return current;
}
