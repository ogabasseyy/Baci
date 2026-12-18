import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';
import { requestedPhoneOptions } from './requested-phone-options';

const PREFERENCE =
  /^(?:(?:i|we)\s+(?:only\s+)?(?:want|need|prefer|would\s+(?:like|prefer))\b|.+\bwould\s+(?:suit\s+(?:me|us)|work\s+for\s+(?:me|us)|be\s+(?:fine|enough|ideal|best))\b)/i;

export function readPhoneOptionEvidence(
  clause: string,
  target: ShoppingPlan['targets'][number],
  referenced = false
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
  const storageQuote = quote(target.optionEvidence?.storage);
  const finishQuote = quote(target.optionEvidence?.colors);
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
        (finishQuote &&
          phoneOptionWords(finishQuote).includes(phoneOptionWords(finish)))
    ),
    conditions: target.conditions.filter(
      (condition) =>
        attached?.conditions.includes(condition) ||
        conditions.includes(condition)
    ),
  };
}
