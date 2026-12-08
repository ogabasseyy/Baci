const MAX_SUMMARY_LENGTH = 240;

export interface SlugLookupErrorSummary {
  code?: string;
  message: string;
}

function summarizeMessageText(raw: string): string {
  const trimmed = raw.trim();
  if (/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) {
    const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
    return title
      ? `Upstream HTML error: ${title.slice(0, 120)}`
      : 'Upstream HTML error response';
  }
  return trimmed.replace(/\s+/g, ' ').slice(0, MAX_SUMMARY_LENGTH);
}

/**
 * Condenses Supabase/PostgREST/network errors (including Cloudflare HTML 5xx
 * error bodies) into a bounded, log-safe object.
 */
export function summarizeSlugLookupError(
  error: unknown
): SlugLookupErrorSummary {
  if (error instanceof Error) {
    const code =
      'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined;
    return {
      ...(code ? { code } : {}),
      message: summarizeMessageText(error.message || 'Unknown error'),
    };
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const code = typeof record.code === 'string' ? record.code : undefined;
    const message =
      typeof record.message === 'string'
        ? summarizeMessageText(record.message)
        : 'Upstream lookup failed';
    return {
      ...(code ? { code } : {}),
      message,
    };
  }
  return {
    message: summarizeMessageText(String(error)),
  };
}
