import { parseCatalogContinuation } from './fast-catalog-continuation';

const SEARCH_SUBJECT =
  /^\s*(?:please\s+)?(?:show(?:\s+me)?|find(?:\s+me)?|suggest|recommend|do\s+you\s+(?:(?:currently|still)\s+)?(?:have|carry|stock|sell)|(?:can|could)\s+i\s+(?:get|buy)|i\s+(?:need|want)|(?:i(?:'m|\s+am)\s+)?looking\s+for)\s+(.+)/i;
const QUESTION_SUBJECT =
  /^\s*(?:what|which)\s+(.{1,96}?)\s+(?:can|could)\s+(?:i|we)\s+(?:get|buy)\b/i;
const EXISTING_SELECTION =
  /^(?:it|them|both|either|else)\b|^(?:ones?|models?|options?|this|that|these|those)(?:\s+(?:ones?|models?|options?))?(?=\s*(?:[.!?,]|$)|\s+(?:in|with)\b)|^(?:the\s+)?(?:first|second|other|more)\s+(?:ones?|models?|options?)\b/i;

export function startsFreshCatalogSearch(text: string): boolean {
  const subject =
    SEARCH_SUBJECT.exec(text)?.[1] ?? QUESTION_SUBJECT.exec(text)?.[1];
  if (!subject || EXISTING_SELECTION.test(subject)) return false;
  const continuation = parseCatalogContinuation(text);
  return !continuation || continuation.requiresFreshSearch === true;
}
