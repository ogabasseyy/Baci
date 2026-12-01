import { WEB_BUSINESS_TYPES } from './web-onboarding-chat-helpers';

export interface OnboardingEntryContext {
  businessName: string | null;
  category: string | null;
  categoryLabel: string | null;
  source: string | null;
  article: string | null;
}

const SAFE_TOKEN_PATTERN = /^[a-z0-9_-]{1,80}$/i;
const ENTRY_STORAGE_KEY = 'baci_onboarding_entry';

function sanitizeQueryToken(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !SAFE_TOKEN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function sanitizeBusinessName(value: string | null): string | null {
  const cleaned = (value ?? '').replace(/\s+/g, ' ').trim();
  if (cleaned.length < 2 || cleaned.length > 60) return null;
  if (/[<>]/.test(cleaned)) return null;
  return cleaned;
}

function parseFromSearch(search: string): OnboardingEntryContext {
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
    businessName: sanitizeBusinessName(
      params.get('name') || params.get('store')
    ),
    category: matchedType?.id ?? null,
    categoryLabel: matchedType?.label ?? null,
    source: sanitizeQueryToken(
      params.get('source') || params.get('utm_source')
    ),
    article: sanitizeQueryToken(params.get('article')),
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
      businessName: sanitizeBusinessName(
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

/**
 * Resolves optional acquisition, vertical, and store-name hints from
 * `/onboarding?...` query parameters and persists them in `sessionStorage` so
 * Google OAuth, Magic Link, and email-confirmation redirects retain them.
 */
export function resolveOnboardingEntryContext(
  search: string
): OnboardingEntryContext {
  const fromQuery = parseFromSearch(search);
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
  return readStoredEntry() ?? fromQuery;
}
