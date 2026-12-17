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
  // The catalogue can have arbitrary merchant-defined finishes. Validate the
  // entire option phrase with the proposed span removed, never just a token.
  const words = phoneOptionWords(options);
  return proposed.filter((color) => {
    const span = phoneOptionWords(color);
    return (
      span.trim() &&
      words.includes(span) &&
      isPhoneOptionOnlyText(omitPhoneOptions(words.replace(span, ' ')))
    );
  });
}

function referencedFinishes(subject: string, proposed: string[]) {
  // Check the whole modifier, so a nested "in" cannot switch the
  // reference from the phone to the object of a use case.
  const modifier = /\b(?:in|with|for|of|on|at|to|from|about)\b/i.exec(subject);
  if (!modifier || isPhoneOptionExcluded(subject.slice(0, modifier.index)))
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
  const finishQuote = quote(target.optionEvidence?.colors);
  // Validate the complete preference, including words after the quote.
  // A planner citation can end partway through a noun phrase.
  const completeQuote =
    finishQuote &&
    clause.split(/[.!?;,]/u).some((part) => {
      const words = phoneOptionWords(part);
      if (!words.endsWith(evidence)) return false;
      // Keep the original punctuation in the enclosing prefix so that
      // contractions and explicit exclusions survive normalization.
      const start = part.toLowerCase().lastIndexOf(
        finishQuote
          .trim()
          .toLowerCase()
          .replace(/[.!?;,]+$/u, '')
      );
      const prefix =
        start < 0 ? words.slice(0, -evidence.length) : part.slice(0, start);
      return !isPhoneOptionExcluded(prefix);
    });
  const preferred = completeQuote
    ? explicitFinishes(
        finishQuote
          .trim()
          .replace(PREFERENCE, '$1')
          .replace(/\bas (?:the )?(?:finish|colou?r)[.!?]?$/i, ''),
        target.colors
      )
    : [];
  const conditionQuote = quote(target.optionEvidence?.conditions);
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
