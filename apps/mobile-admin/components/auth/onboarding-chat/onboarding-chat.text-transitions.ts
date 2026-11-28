import {
  type OnboardingChatData,
  type OnboardingChatStep,
  transitionFromTextInput as sharedTransitionFromTextInput,
  type TransitionResult,
} from '@baci/shared/onboarding-chat';
import { BUSINESS_TYPES } from '@/constants/business-types';
import { COUNTRIES } from '@/constants/countries';

export function transitionFromTextInput(
  step: OnboardingChatStep,
  rawText: string,
  data: OnboardingChatData,
  isCustomizingSlug = false,
  returnToSummary = false
): TransitionResult {
  return sharedTransitionFromTextInput({
    step,
    rawText,
    data,
    countries: COUNTRIES,
    businessTypes: BUSINESS_TYPES,
    isCustomizingSlug,
    returnToSummary,
  });
}
