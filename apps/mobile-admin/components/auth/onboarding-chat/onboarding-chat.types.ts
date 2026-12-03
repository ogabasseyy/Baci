import {
  DEFAULT_BRAND_COLORS,
  type OnboardingChatData,
  type OnboardingChatMessage,
  type OnboardingChatStep,
} from '@baci/shared/onboarding-chat';
import type { User } from '@supabase/supabase-js';
import { requiresOwnerNameFields } from '@/components/auth/register/requires-owner-name-fields';
import { BUSINESS_TYPES } from '@/constants/business-types';
import { COUNTRIES } from '@/constants/countries';

export {
  DEFAULT_BRAND_COLORS,
  isReservedStoreSlug,
  isValidOnboardingPhone,
  isValidStoreSlug,
  normalizePersonName,
  type OnboardingBrandColors,
  type OnboardingBusinessTypeOption,
  type OnboardingChatData,
  type OnboardingChatMessage,
  type OnboardingChatStep,
  type OnboardingCountryOption,
  parseFullNameInput,
  type QuickReplyOption,
  sanitizeSlugInput,
  slugifyBusinessName,
  TOP_COUNTRY_CODES,
} from '@baci/shared/onboarding-chat';

function metadataString(user: User, key: string): string {
  const value = user.user_metadata?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

export function ownerNamesFromMetadata(user: User): {
  firstName: string;
  lastName: string;
} {
  const fullName =
    metadataString(user, 'full_name') || metadataString(user, 'name');
  const nameParts = fullName.split(/\s+/).filter(Boolean);
  const firstName = metadataString(user, 'first_name') || nameParts[0] || '';
  const lastName =
    metadataString(user, 'last_name') || nameParts.slice(1).join(' ');

  return { firstName, lastName };
}

export function initialOnboardingChatData(user: User): OnboardingChatData {
  const { firstName, lastName } = ownerNamesFromMetadata(user);
  return {
    firstName,
    lastName,
    phone: '',
    businessName: '',
    businessType: '',
    otherBusinessType: '',
    country: 'NG',
    slug: '',
    slugIsCustom: false,
    // Never pre-seed personal OAuth avatars as public store branding.
    logoUrl: '',
    brandColors: DEFAULT_BRAND_COLORS,
  };
}

export function getInitialChatStep(
  data: OnboardingChatData
): OnboardingChatStep {
  return requiresOwnerNameFields(data.firstName, data.lastName)
    ? 'owner_name'
    : 'country';
}

export function getCountryName(code: string): string {
  return COUNTRIES.find((country) => country.code === code)?.name ?? code;
}

export function getBusinessTypeLabel(
  businessType: string,
  otherBusinessType?: string
): string {
  if (businessType === 'other' && otherBusinessType?.trim()) {
    return otherBusinessType.trim();
  }
  return (
    BUSINESS_TYPES.find((item) => item.id === businessType)?.label ??
    businessType
  );
}

export function buildWelcomeMessage(
  data: OnboardingChatData,
  step: OnboardingChatStep
): string {
  if (step === 'owner_name') {
    return "Hi! I'm Baci. Let's set up your store together in a couple of minutes. First, what's your full name?";
  }
  const greetingName = data.firstName ? `, ${data.firstName}` : '';
  return `Welcome to Baci${greetingName}! Let's set up your store together. Where is your business based?`;
}

export function createInitialConversation(user: User | null): {
  data: OnboardingChatData;
  step: OnboardingChatStep;
  messages: OnboardingChatMessage[];
} {
  const data = initialOnboardingChatData(
    user ?? ({ user_metadata: {} } as User)
  );
  const step = getInitialChatStep(data);
  return {
    data,
    step,
    messages: [
      {
        id: 'welcome',
        role: 'assistant',
        text: buildWelcomeMessage(data, step),
      },
    ],
  };
}
