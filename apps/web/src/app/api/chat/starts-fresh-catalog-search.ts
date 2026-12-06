import { parseCatalogContinuation } from './fast-catalog-continuation';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';

const SEARCH_SUBJECT =
  /^\s*(?:please\s+)?(?:(?:(?:can|could|would)\s+you\s+)?(?:show(?:\s+me)?|find(?:\s+me)?|suggest|recommend)|do\s+you\s+(?:(?:currently|still)\s+)?(?:have|carry|stock|sell)|have\s+you\s+got|(?:can|could|may)\s+i\s+(?:get|buy|see|browse|look\s+at)|i\s+(?:need|want)|(?:i(?:'m|\s+am)\s+)?looking\s+for)\s+(.+)/i;
const QUESTION_SUBJECT =
  /^\s*(?:what|which)\s+(.{1,96}?)\s+(?:can|could)\s+(?:i|we)\s+(?:get|buy)\b/i;
const AVAILABILITY_SUBJECT =
  /^\s*(?:is|are)\s+there\s+(?:(?:currently|still)\s+)?(.+)/i;
const STOCK_SUBJECT =
  /^\s*(?:is|are)\s+(.{1,96}?)\s+(?:(?:currently|still)\s+)?(?:in[ -]+stock|available)\b/i;
const ALTERNATIVE_SUBJECT = /^\s*(?:how|what)\s+about\s+([a-z][^.!?]*)/i;
const EXISTING_SELECTION =
  /^(?:it|they|them|both|either|else)\b|^(?:ones?|models?|options?|this|that|these|those)(?:\s+(?:ones?|models?|options?))?(?=\s*(?:[.!?,]|$)|\s+(?:in|with)\b)|^(?:the\s+)?(?:first|second|former|latter|other|more|another)\s+(?:ones?|models?|options?)\b|^(?:one|any)\s+of\s+(?:them|these|those)\b|^any(?:\s+(?:more|others?))?\s*[?.!]*$/i;
const ALTERNATIVE_REFINEMENT =
  /^(?:(?:an?|the)\s+)?(?:(?:cheaper|similar|different|more affordable)\s+(?:ones?|models?|options?)\b|(?:new|used|open[ -]box)\s*[?!.]*$)/i;
const CONTEXTUAL_ATTRIBUTE =
  /^(?:(?:the|its|their)\s+(?:battery|(?:(?:front|rear|main|selfie)\s+)?camera|screens?|displays?|speakers?|audio|processor|charging|storage|memory|ram)|(?:(?:the|its|their)\s+)?(?:battery\s+(?:life|health|capacity)|camera\s+quality|charging\s+speed|screen\s+size|storage\s+capacity|sound\s+quality|performance))\s*[?!.]*$/i;
const BARE_SUBJECT =
  /^(?!(?:what|which|how|can|could|would|should|do|does|is|are)\b)[\p{L}][\p{L}\p{N}-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}-]*){0,5}[.!?,;]*$/iu;

export function startsFreshCatalogSearch(
  text: string,
  { includeBareSubject = false }: { includeBareSubject?: boolean } = {}
): boolean {
  const subject =
    SEARCH_SUBJECT.exec(text)?.[1] ??
    QUESTION_SUBJECT.exec(text)?.[1] ??
    AVAILABILITY_SUBJECT.exec(text)?.[1] ??
    STOCK_SUBJECT.exec(text)?.[1];
  const alternative = subject ? undefined : ALTERNATIVE_SUBJECT.exec(text)?.[1];
  const trimmed = text.trim();
  const bareSubject =
    !subject && !alternative && includeBareSubject && BARE_SUBJECT.test(trimmed)
      ? trimmed
      : undefined;
  const target = subject ?? alternative ?? bareSubject;
  if (
    !target ||
    EXISTING_SELECTION.test(target) ||
    (!subject &&
      (ALTERNATIVE_REFINEMENT.test(target) ||
        CONTEXTUAL_ATTRIBUTE.test(target)))
  )
    return false;
  if (bareSubject) {
    const { storage, colors, conditions, cleared } =
      parseRequestedPhoneOptions(bareSubject);
    if (storage.length || colors.length || conditions.length || cleared?.length)
      return false;
  }
  const continuation = parseCatalogContinuation(text);
  return !continuation || continuation.requiresFreshSearch === true;
}
