import {
  type OnboardingChatData,
  type QuickReplyOption,
  transitionFromCountry as sharedTransitionFromCountry,
  transitionFromQuickReply as sharedTransitionFromQuickReply,
  type TransitionResult,
} from '@baci/shared/onboarding-chat';
import { COUNTRIES } from '@/constants/countries';

export {
  exchangeMessages,
  type PendingMessage,
  summaryRecapMessages,
  type TransitionResult,
  transitionFromBusinessName,
} from '@baci/shared/onboarding-chat';

export function transitionFromCountry(
  code: string,
  name?: string
): TransitionResult {
  return sharedTransitionFromCountry(code, name, COUNTRIES);
}

export function transitionFromQuickReply(params: {
  option: QuickReplyOption;
  data: OnboardingChatData;
  previewLogoUri: string | null;
  previewColors: OnboardingChatData['brandColors'] | null;
  returnToSummary?: boolean;
}): TransitionResult {
  return sharedTransitionFromQuickReply({
    ...params,
    countries: COUNTRIES,
  });
}
