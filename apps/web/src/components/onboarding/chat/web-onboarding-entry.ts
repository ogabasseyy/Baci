import { WEB_BUSINESS_TYPES } from './web-onboarding-chat-helpers';

export interface OnboardingEntryContext {
  category: string | null;
  categoryLabel: string | null;
  source: string | null;
  article: string | null;
  storeName: string | null;
}

const SAFE_TOKEN_PATTERN = /^[a-z0-9_-]{1,80}$/i;
const ENTRY_STORAGE_KEY = 'baci_onboarding_entry';
const MAX_STORE_NAME_LENGTH = 60;

function sanitizeQueryToken(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || !SAFE_TOKEN_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function sanitizeStoreName(value: string | null): string | null {
  if (!value) return null;
  const cleaned = Array.from(value)
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f && char !== '<' && char !== '>';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_STORE_NAME_LENGTH)
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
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
    category: matchedType?.id ?? null,
    categoryLabel: matchedType?.label ?? null,
    source: sanitizeQueryToken(
      params.get('source') || params.get('utm_source')
    ),
    article: sanitizeQueryToken(params.get('article')),
    storeName: sanitizeStoreName(params.get('name')),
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
      category: matchedType?.id ?? null,
      categoryLabel: matchedType?.label ?? null,
      source: sanitizeQueryToken(
        typeof record.source === 'string' ? record.source : null
      ),
      article: sanitizeQueryToken(
        typeof record.article === 'string' ? record.article : null
      ),
      storeName: sanitizeStoreName(
        typeof record.storeName === 'string' ? record.storeName : null
      ),
    };
  } catch {
    return null;
  }
}

/**
 * Resolves optional acquisition & vertical hints from `/onboarding?...` query
 * parameters and persists them in `sessionStorage` so Google OAuth, Magic Link,
 * and email-confirmation redirects retain the pre-selected vertical and name.
 */
export function resolveOnboardingEntryContext(
  search: string
): OnboardingEntryContext {
  const fromQuery = parseFromSearch(search);
  const hasQueryValues = Boolean(
    fromQuery.category ||
      fromQuery.source ||
      fromQuery.article ||
      fromQuery.storeName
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
