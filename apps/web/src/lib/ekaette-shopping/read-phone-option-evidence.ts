import { getPhoneLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { isPhoneOptionExcluded } from '@/app/api/chat/is-phone-option-excluded';
import { isPhoneOptionOnlyText } from '@/app/api/chat/is-phone-option-only-text';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';
import { requestedPhoneOptions } from './requested-phone-options';

const PREFERENCE =
  /^(?:(?:i|we)\s+(?:only\s+)?(?:want|need|prefer|would\s+(?:like|prefer))\b|(.+)\bwould\s+(?:suit\s+(?:me|us)|work\s+for\s+(?:me|us)|be\s+(?:fine|enough|ideal|best))\b)/i;

function explicitFinishes(options: string, proposed: string[]) {
  // Validate a complete group of merchant-defined alternatives together.
  // Mask longer spans first so "mystic bronze" does not also select "bronze".
  let remaining = phoneOptionWords(options)
    .replace(/\b(?:instead|if available|if possible)\s*$/i, ' ')
    .replace(/\bas (?:the )?(?:finish|colou?r)\b/g, ' ')
    .replace(/\bof (storage|capacity)\b/g, ' $1 ');
  const matched = new Set<string>();
  const spans = proposed
    .map((color) => ({ color, span: phoneOptionWords(color) }))
    .sort((a, b) => b.span.length - a.span.length);
  for (const { color, span } of spans) {
    if (!span.trim() || !remaining.includes(span)) continue;
    matched.add(color);
    remaining = remaining.replaceAll(span, ' | ');
  }
  if (!isPhoneOptionOnlyText(omitPhoneOptions(remaining.replaceAll('|', ' '))))
    return [];
  return proposed.filter((color) => matched.has(color));
}

function referencedFinishes(subject: string, proposed: string[]) {
  // Check the whole modifier, so a nested "in" cannot switch the
  // reference from the phone to the object of a use case.
  const modifier = /\b(?:in|with|for|of|on|at|to|from|about)\b/i.exec(subject);
  if (!modifier) return [];
  const before = subject.slice(0, modifier.index);
  if (
    isPhoneOptionExcluded(before) ||
    Array.from(before.matchAll(/\b\p{L}+/gu)).some((word) =>
      isPhoneOptionExcluded(before.slice(0, word.index))
    )
  )
    return [];
  const options = subject.slice(modifier.index);
  return explicitFinishes(options, proposed);
}

export function readPhoneOptionEvidence(
  clause: string,
  target: ShoppingPlan['targets'][number],
  referenced = false,
  suggested = false
) {
  // A reference identifies the phone. Only accept unquoted changes from
  // a direct shopping subject consisting entirely of configuration options.
  const attached = referenced ? requestedPhoneOptions(clause) : undefined;
  const text = phoneOptionWords(clause);
  const quote = (value?: string) => {
    const phrase = phoneOptionWords(value ?? '');
    return value &&
      PREFERENCE.test(phrase.trim()) &&
      text.includes(phrase) &&
      !hasNegatedPhoneSelection(value)
      ? value
      : undefined;
  };
  // The planner may quote just the changed value or the whole request.
  // Require the finish in both the quote and the same active subject.
  // Parse in context so a clipped quote cannot hide a negation or idiom.
  const subject = referenced ? getPhoneLookupSubject(clause)?.value : undefined;
  const source =
    subject ?? (suggested && !/[.?!;]\s+\S/u.test(clause) ? clause : undefined);
  const evidence = phoneOptionWords(target.optionEvidence?.colors ?? '');
  const finishes =
    source && evidence.trim() && text.includes(evidence)
      ? referencedFinishes(source, target.colors).filter((color) =>
          evidence.includes(phoneOptionWords(color))
        )
      : [];
  const storageQuote = quote(target.optionEvidence?.storage);
  // Citations identify spans, not the boundaries of the user's preference.
  // Validate the surrounding option group even if the planner quotes only
  // the finish or also includes a separate follow-up question.
  const groups = (citation?: string) => {
    const cited = phoneOptionWords(citation ?? '');
    if (!cited.trim() || !text.includes(cited)) return [];
    return clause
      .split(/[.!?;](?!\d)/u)
      .map((part) => part.trim())
      .filter((part) => {
        const words = phoneOptionWords(part);
        return words.trim() && (cited.includes(words) || words.includes(cited));
      });
  };
  const preferred = groups(target.optionEvidence?.colors).flatMap((group) => {
    const start = group.toLowerCase().indexOf(
      target.optionEvidence?.colors
        ?.trim()
        .toLowerCase()
        .replace(/[.!?;]+$/u, '') ?? ''
    );
    const from = start > 0 && PREFERENCE.test(group.slice(start)) ? start : 0;
    if (isPhoneOptionExcluded(group.slice(0, from))) return [];
    const preference = group.slice(from);
    if (!PREFERENCE.test(preference)) return [];
    const options = preference.replace(PREFERENCE, '$1');
    return options
      .split(/\bas (?:the )?(?:finish|colou?r)\b/i)
      .flatMap((part) => {
        const selection = part
          .trim()
          .replace(/^(?:or|and)\s+/i, '')
          .replace(PREFERENCE, '$1');
        return explicitFinishes(selection, target.colors);
      })
      .filter((color) => evidence.includes(phoneOptionWords(color)));
  });
  const citedConditions = target.optionEvidence?.conditions;
  const standaloneCondition = referenced
    ? groups(citedConditions).find(
        (part) =>
          isPhoneOptionOnlyText(
            omitPhoneOptions(part).replace(/\bonly\b/gi, ' ')
          ) &&
          !hasNegatedPhoneSelection(part) &&
          parsePhoneOptions(part).conditions.length
      )
    : undefined;
  const conditionQuote = standaloneCondition ?? quote(citedConditions);
  const storage = storageQuote ? parsePhoneOptions(storageQuote).storage : [];
  const conditions = conditionQuote
    ? parsePhoneOptions(conditionQuote).conditions
    : [];
  return {
    storage: target.storage.filter(
      (size) => attached?.storage.includes(size) || storage.includes(size)
    ),
    colors: target.colors.filter(
      (finish) =>
        attached?.colors.includes(finish) ||
        finishes.includes(finish) ||
        preferred.includes(finish)
    ),
    conditions: target.conditions.filter(
      (condition) =>
        attached?.conditions.includes(condition) ||
        conditions.includes(condition)
    ),
  };
}
