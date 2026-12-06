import { parseCatalogContinuation } from './fast-catalog-continuation';

const SEARCH_SUBJECT =
  /^\s*(?:please\s+)?(?:(?:(?:can|could|would)\s+you\s+)?(?:show(?:\s+me)?|find(?:\s+me)?|suggest|recommend)|do\s+you\s+(?:(?:currently|still)\s+)?(?:have|carry|stock|sell)|(?:can|could)\s+i\s+(?:get|buy)|i\s+(?:need|want)|(?:i(?:'m|\s+am)\s+)?looking\s+for)\s+(.+)/i;
const QUESTION_SUBJECT =
  /^\s*(?:what|which)\s+(.{1,96}?)\s+(?:can|could)\s+(?:i|we)\s+(?:get|buy)\b/i;
const ALTERNATIVE_SUBJECT = /^\s*(?:how|what)\s+about\s+([a-z][^.!?]*)/i;
const EXISTING_SELECTION =
  /^(?:it|them|both|either|else)\b|^(?:ones?|models?|options?|this|that|these|those)(?:\s+(?:ones?|models?|options?))?(?=\s*(?:[.!?,]|$)|\s+(?:in|with)\b)|^(?:the\s+)?(?:first|second|former|latter|other|more|another)\s+(?:ones?|models?|options?)\b|^one\s+of\s+(?:them|these|those)\b/i;
const ALTERNATIVE_REFINEMENT =
  /^(?:(?:an?|the)\s+)?(?:(?:cheaper|similar|different|more affordable)\s+(?:ones?|models?|options?)\b|(?:new|used|open[ -]box)\s*[?!.]*$)/i;

export function startsFreshCatalogSearch(text: string): boolean {
  const subject =
    SEARCH_SUBJECT.exec(text)?.[1] ?? QUESTION_SUBJECT.exec(text)?.[1];
  const alternative = subject ? undefined : ALTERNATIVE_SUBJECT.exec(text)?.[1];
  const target = subject ?? alternative;
  if (
    !target ||
    EXISTING_SELECTION.test(target) ||
    (alternative && ALTERNATIVE_REFINEMENT.test(alternative))
  )
    return false;
  const continuation = parseCatalogContinuation(text);
  return !continuation || continuation.requiresFreshSearch === true;
}
