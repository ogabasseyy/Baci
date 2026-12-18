import { calculateReadingTime } from './blog-utils';

const MAX_CONTENT_TRAVERSAL_DEPTH = 16;

function collectStructuredContentText(
  node: unknown,
  chunks: string[],
  depth = 0
): void {
  if (!node || depth > MAX_CONTENT_TRAVERSAL_DEPTH) {
    return;
  }
  if (typeof node === 'string') {
    chunks.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectStructuredContentText(item, chunks, depth + 1);
    }
    return;
  }
  if (typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (typeof record.text === 'string' && record.text.trim()) {
      chunks.push(record.text);
    }
    if (Array.isArray(record.content)) {
      collectStructuredContentText(record.content, chunks, depth + 1);
    }
  }
}

function tryParseStructuredJsonString(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      if (record.type === 'doc' || Array.isArray(record.content)) {
        return parsed;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveBlogReadingTimeMinutes({
  content,
  reading_time_minutes,
  word_count,
}: {
  content?: unknown;
  reading_time_minutes?: number | null;
  word_count?: number | null;
}): number | null {
  if (
    typeof reading_time_minutes === 'number' &&
    Number.isFinite(reading_time_minutes) &&
    reading_time_minutes > 0
  ) {
    return Math.round(reading_time_minutes);
  }

  if (
    typeof word_count === 'number' &&
    Number.isFinite(word_count) &&
    word_count > 0
  ) {
    return Math.max(1, Math.ceil(word_count / 200));
  }

  const structuredCandidate =
    typeof content === 'string'
      ? tryParseStructuredJsonString(content)
      : content && typeof content === 'object'
        ? content
        : null;

  if (structuredCandidate) {
    const textChunks: string[] = [];
    collectStructuredContentText(structuredCandidate, textChunks);
    const plainText = textChunks.join(' ').trim();
    if (plainText.length > 0) {
      const computed = calculateReadingTime(plainText);
      return computed > 0 ? computed : null;
    }
    return null;
  }

  if (typeof content === 'string' && content.trim().length > 0) {
    const computed = calculateReadingTime(content);
    return computed > 0 ? computed : null;
  }

  return null;
}
