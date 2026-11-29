import type {
  OnboardingChatData,
  TransitionResult,
} from '@baci/shared/onboarding-chat';
import type { createClient } from '@/lib/supabase/client';
import { WEB_BUSINESS_TYPES } from './web-onboarding-chat-helpers';

export interface OnboardingEntryContext {
  category: string | null;
  categoryLabel: string | null;
  source: string | null;
  article: string | null;
}

const SAFE_TOKEN_PATTERN = /^[a-z0-9_-]{1,80}$/i;

function sanitizeQueryToken(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !SAFE_TOKEN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/**
 * Reads optional acquisition & vertical hints from `/onboarding?...` query
 * parameters so visitors arriving from blog playbooks or campaigns get a
 * tailored welcome and pre-selected business category.
 */
export function parseOnboardingEntryContext(
  search: string
): OnboardingEntryContext {
  const params = new URLSearchParams(search);
  const rawCategory = (
    params.get('category') ||
    params.get('businessType') ||
    ''
  )
    .trim()
    .toLowerCase();
  const matchedType = WEB_BUSINESS_TYPES.find(
    (item) => item.id !== 'other' && item.id.toLowerCase() === rawCategory
  );

  return {
    category: matchedType?.id ?? null,
    categoryLabel: matchedType?.label ?? null,
    source: sanitizeQueryToken(
      params.get('source') || params.get('utm_source')
    ),
    article: sanitizeQueryToken(params.get('article')),
  };
}

export function buildEntryWelcomeMessage(
  entry: OnboardingEntryContext
): string {
  if (entry.categoryLabel) {
    return `Hi! I'm Baci. Let's get your ${entry.categoryLabel} store live in a couple of minutes. First, how would you like to create your account?`;
  }
  return "Hi! I'm Baci. Let's get your online store live in a couple of minutes. First, how would you like to create your account?";
}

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

export async function hasCompletedMerchant(
  supabase: ReturnType<typeof createClient>,
  userId: string
): Promise<boolean> {
  if (typeof supabase.from !== 'function') return false;
  try {
    const { data: existingMerchant } = await supabase
      .from('merchants')
      .select('business_name')
      .eq('user_id', userId)
      .maybeSingle();
    return Boolean(existingMerchant?.business_name);
  } catch {
    return false;
  }
}
