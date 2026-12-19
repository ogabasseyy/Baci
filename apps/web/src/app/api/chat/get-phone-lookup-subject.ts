import { sanitizeSearchQuery } from '@/lib/sanitize-core';
import { analyzeFastCatalogBudget } from './fast-catalog-budget';

const PRICE_SUBJECT =
  /^(?:please\s+)?(?:how\s+much\s+(?:(?:is|are|was|were)\s+|does\s+)|(?:(?:what(?:['’]s|\s+is)\s+)?(?:the\s+)?)?(?:price|cost)\s+(?:of|for)\s+)(.+)$/di;
const AVAILABILITY_SUBJECT =
  /^(?:please\s+)?(?:(?:is|are|was|were)\s+(.+?)\s+(?:available|in stock|sold out)\b|(?:do you (?:have|carry|sell|stock)|can i (?:get|buy))\s+(.+))/di;
const DIRECT_SHOPPING_SUBJECT =
  /^(?:please\s+)?(?:show(?:\s+me)?|find\s+me|(?:i(?:'m| am)\s+)?looking\s+for)\s+(.+)/di;
const POSTFIX_DETAIL_SUBJECT =
  /^(?!(?:what|how|is|are|do|can|does|which)\b)(.+?)\s+(?:price|cost|availability|(?:in\s+)?stock|specs?|specifications|details)(?:\s+please)?[?.!]*$/di;

function readSubject(match: RegExpExecArray | null, group = 1) {
  const indices = match?.indices?.[group];
  if (!indices) return null;
  const [start, end] = indices;
  // Keep the operand offsets for option attachment and the full span for
  // consumers that need to inspect only the unconsumed refinements.
  const requestEnd = match?.indices?.[0]?.[1] ?? end;
  return { value: match?.[group] ?? '', start, end, requestEnd };
}

export function getPhoneLookupSubject(text: string) {
  // Later sentences can refine the lookup without becoming part of its subject.
  const boundary = text.search(/[.?!;](?=\s)/);
  const question = boundary === -1 ? text : text.slice(0, boundary + 1);
  const price = readSubject(PRICE_SUBJECT.exec(question));
  if (price) {
    const value = /^(?:please\s+)?how much does\b/i.test(question)
      ? price.value.replace(/\s+cost[.!?;\s]*$/i, '')
      : price.value;
    return {
      kind: 'price',
      ...price,
      value,
      end: price.start + value.length,
    } as const;
  }
  const availability = AVAILABILITY_SUBJECT.exec(question);
  const stockSubject =
    readSubject(availability) ?? readSubject(availability, 2);
  if (stockSubject) return { kind: 'availability', ...stockSubject } as const;
  const direct = readSubject(DIRECT_SHOPPING_SUBJECT.exec(question));
  if (direct) return { kind: 'direct', ...direct } as const;
  const postfix = readSubject(POSTFIX_DETAIL_SUBJECT.exec(question));
  return postfix ? ({ kind: 'postfix', ...postfix } as const) : null;
}

// General merchant search needs the complete product noun phrase. The fast
// catalogue can remove categories only because it passes them separately.
export function merchantLookupSubject(text: string, currency: string) {
  const { searchText } = analyzeFastCatalogBudget(text, currency);
  const subject = getPhoneLookupSubject(searchText.trim())?.value;
  if (!subject) return;
  return sanitizeSearchQuery(
    subject
      .trim()
      .replace(/^(?:an?|the)\s+/iu, '')
      .replace(/[?.!]+$/u, '')
  ).trim();
}
