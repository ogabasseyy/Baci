import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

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
    return phrase.trim() && text.includes(phrase) ? value : undefined;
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
