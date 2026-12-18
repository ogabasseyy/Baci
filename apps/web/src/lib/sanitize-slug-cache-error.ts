const MAX_SUMMARY_LENGTH = 240;
const MAX_DETAIL_LENGTH = 200;
const MAX_HINT_LENGTH = 160;
const HTML_DETECTION_PREFIX_LENGTH = 512;

export interface SlugLookupErrorSummary {
  code?: string;
  message: string;
  details?: string;
  hint?: string;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function summarizeMessageText(
  raw: string,
  maxLength = MAX_SUMMARY_LENGTH
): string {
  const withoutBom = raw.replace(/^\uFEFF/, '').trim();
  const prefix = withoutBom.slice(0, HTML_DETECTION_PREFIX_LENGTH);
  if (/<!doctype\s+html\b|<html\b/i.test(prefix)) {
    const titleMatch = withoutBom.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch?.[1] ? collapseWhitespace(titleMatch[1]) : '';
    return title
      ? `Upstream HTML error: ${title.slice(0, 120)}`
      : 'Upstream HTML error response';
  }
  return collapseWhitespace(withoutBom).slice(0, maxLength);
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
      'code' in error && typeof error.code === 'string' && error.code.trim()
        ? error.code.trim()
        : undefined;
    return {
      ...(code ? { code } : {}),
      message: summarizeMessageText(error.message || 'Unknown error'),
    };
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const code =
      typeof record.code === 'string' && record.code.trim()
        ? record.code.trim()
        : undefined;
    const message =
      typeof record.message === 'string'
        ? summarizeMessageText(record.message)
        : 'Upstream lookup failed';
    const rawDetails =
      typeof record.details === 'string' ? record.details.trim() : '';
    const details = rawDetails
      ? summarizeMessageText(rawDetails, MAX_DETAIL_LENGTH)
      : undefined;
    const rawHint = typeof record.hint === 'string' ? record.hint.trim() : '';
    const hint = rawHint
      ? collapseWhitespace(rawHint).slice(0, MAX_HINT_LENGTH)
      : undefined;
    return {
      ...(code ? { code } : {}),
      message,
      ...(details ? { details } : {}),
      ...(hint ? { hint } : {}),
    };
  }
  return {
    message: summarizeMessageText(String(error)),
  };
}
