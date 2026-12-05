import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

const PREFERENCE =
  /^(?:(?:i|we)\s+(?:only\s+)?(?:want|need|prefer|would\s+(?:like|prefer))\b|.+\bwould\s+(?:suit\s+(?:me|us)|work\s+for\s+(?:me|us)|be\s+(?:fine|enough|ideal|best))\b)/i;

export const phoneOptionWords = (value: string) =>
  ` ${value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bgrey\b/g, 'gray')
    .trim()} `;

export function readPhoneOptionEvidence(
  clause: string,
  target: ShoppingPlan['targets'][number]
) {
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
    storage: target.storage.filter((size) => storage.includes(size)),
    colors: finishQuote
      ? target.colors.filter((finish) =>
          phoneOptionWords(finishQuote).includes(phoneOptionWords(finish))
        )
      : [],
    conditions: target.conditions.filter((condition) =>
      conditions.includes(condition)
    ),
  };
}

import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
