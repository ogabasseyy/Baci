import {
  type OnboardingChatData,
  slugifyBusinessName,
} from '@baci/shared/onboarding-chat';
import { sanitizeOnboardingStoreName } from '@/lib/sanitize-onboarding-store-name';
import { WEB_BUSINESS_TYPES } from './web-onboarding-chat-helpers';

export interface OnboardingEntryContext {
  businessName: string | null;
  category: string | null;
  categoryLabel: string | null;
  source: string | null;
  article: string | null;
}

export const EMPTY_ONBOARDING_ENTRY: OnboardingEntryContext = {
  businessName: null,
  category: null,
  categoryLabel: null,
  source: null,
  article: null,
};

const SAFE_TOKEN_PATTERN = /^[a-z0-9_-]{1,80}$/i;
const ENTRY_STORAGE_KEY = 'baci_onboarding_entry';
const EXPLICIT_ENTRY_PARAM_KEYS = [
  'name',
  'store',
  'category',
  'businessType',
  'source',
  'utm_source',
  'article',
] as const;

function sanitizeQueryToken(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !SAFE_TOKEN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function parseFromSearch(search: string): {
  entry: OnboardingEntryContext;
  hasExplicitParams: boolean;
} {
  const params = new URLSearchParams(search);
  const hasExplicitParams = EXPLICIT_ENTRY_PARAM_KEYS.some((key) =>
    params.has(key)
  );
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
    hasExplicitParams,
    entry: {
      businessName: sanitizeOnboardingStoreName(
        params.get('name') || params.get('store')
      ),
      category: matchedType?.id ?? null,
      categoryLabel: matchedType?.label ?? null,
      source: sanitizeQueryToken(
        params.get('source') || params.get('utm_source')
      ),
      article: sanitizeQueryToken(params.get('article')),
    },
  };
}

function readStoredEntry(): OnboardingEntryContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(ENTRY_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const rawCategory =
      typeof record.category === 'string' ? record.category.toLowerCase() : '';
    const matchedType = rawCategory
      ? WEB_BUSINESS_TYPES.find(
          (item) => item.id !== 'other' && item.id.toLowerCase() === rawCategory
        )
      : undefined;
    return {
      businessName: sanitizeOnboardingStoreName(
        typeof record.businessName === 'string' ? record.businessName : null
      ),
      category: matchedType?.id ?? null,
      categoryLabel: matchedType?.label ?? null,
      source: sanitizeQueryToken(
        typeof record.source === 'string' ? record.source : null
      ),
      article: sanitizeQueryToken(
        typeof record.article === 'string' ? record.article : null
      ),
    };
  } catch {
    return null;
  }
}

export function applyOnboardingEntryDefaults(
  base: OnboardingChatData,
  entry: OnboardingEntryContext
): OnboardingChatData {
  return {
    ...base,
    ...(entry.category ? { businessType: entry.category } : {}),
    ...(entry.businessName
      ? {
          businessName: entry.businessName,
          slug: slugifyBusinessName(entry.businessName),
        }
      : {}),
  };
}

export function buildInitialOnboardingWelcomeText(
  entry: OnboardingEntryContext
): string {
  if (entry.businessName) {
    return `Hi! I'm Baci. Your ${entry.businessName} storefront preview is ready — create your free account to claim it and launch in 2 minutes!`;
  }
  if (entry.categoryLabel) {
    return `Hi! I'm Baci. Let's get your ${entry.categoryLabel} store live in a couple of minutes. First, how would you like to create your account?`;
  }
  return "Hi! I'm Baci. Let's get your online store live in a couple of minutes. First, how would you like to create your account?";
}

export function buildStoreWelcomeText(
  needsName: boolean,
  firstName: string
): string {
  return needsName
    ? "Welcome to Baci! Let's set up your store together. First, what's your full name?"
    : `Welcome to Baci, ${firstName}! Let's set up your store together. Where is your business based?`;
}

export function clearStoredOnboardingEntry(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ENTRY_STORAGE_KEY);
  } catch {
    // Ignore storage errors in private browsing.
  }
}

/**
 * Serializes sanitized onboarding entry parameters for inclusion in OAuth,
 * email-confirmation, and magic-link redirect URLs so cross-tab redirects
 * preserve store name and category attribution.
 */
export function buildOnboardingEntryQueryString(
  entry: OnboardingEntryContext
): string {
  const params = new URLSearchParams();
  const source = sanitizeQueryToken(entry.source);
  const article = sanitizeQueryToken(entry.article);
  const category = sanitizeQueryToken(entry.category);
  const businessName = sanitizeOnboardingStoreName(entry.businessName);
  if (source) params.set('source', source);
  if (article) params.set('article', article);
  if (category) params.set('category', category);
  if (businessName) params.set('name', businessName);
  return params.toString();
}

/**
 * Resolves optional acquisition, vertical, and store-name hints from
 * `/onboarding?...` query parameters and persists them in `sessionStorage` so
 * Google OAuth, Magic Link, and email-confirmation redirects retain them.
 */
export function resolveOnboardingEntryContext(
  search: string
): OnboardingEntryContext {
  const { entry: fromQuery, hasExplicitParams } = parseFromSearch(search);
  const hasQueryValues = Boolean(
    fromQuery.businessName ||
      fromQuery.category ||
      fromQuery.source ||
      fromQuery.article
  );
  if (hasQueryValues) {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(
          ENTRY_STORAGE_KEY,
          JSON.stringify(fromQuery)
        );
      } catch {
        // Ignore storage quota / private browsing errors.
      }
    }
    return fromQuery;
  }
  if (hasExplicitParams) {
    clearStoredOnboardingEntry();
    return fromQuery;
  }
  return readStoredEntry() ?? fromQuery;
}
