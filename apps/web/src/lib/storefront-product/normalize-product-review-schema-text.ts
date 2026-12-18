import { stripHtmlTags } from '@/lib/sanitize-core';

export const MAX_PRODUCT_REVIEW_BODY_LENGTH = 280;
export const MAX_PRODUCT_REVIEW_AUTHOR_LENGTH = 80;

export function normalizePlainReviewText(
  value: string | null | undefined,
  maxLength: number
): string {
  if (!value) return '';
  const cleaned = stripHtmlTags(value).replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const sliced = cleaned.slice(0, maxLength - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

export function normalizeProductReviewDate(
  value: string | null | undefined,
  options?: { dateOnly?: boolean }
): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  if (options?.dateOnly) {
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime())
      ? ''
      : parsed.toISOString().slice(0, 10);
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : '';
  }
  return trimmed;
}
