import { hasRequestedPhoneFinish } from '@/app/api/chat/has-requested-phone-finish';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';
import { readPhoneOptionEvidence } from './read-phone-option-evidence';

import { verifiedConditionExclusion } from './verified-condition-exclusion';

function groundedColors(text: string, parsed: string[], proposed: string[]) {
  const clause = phoneOptionWords(text);
  const explicit = proposed.filter((color) => {
    const phrase = phoneOptionWords(color);
    const recognized = parsePhoneOptions(color).colors.includes(color);
    return (
      phrase.trim() &&
      clause.includes(phrase) &&
      (parsed.includes(color) ||
        (!recognized && hasRequestedPhoneFinish(text, color)))
    );
  });
  // Do not turn a word inside a full finish into an alternative finish.
  const remaining = explicit.reduce(
    (unmatched, color) => unmatched.replaceAll(phoneOptionWords(color), ' '),
    clause
  );
  return [
    ...parsed.filter((color) => remaining.includes(phoneOptionWords(color))),
    ...explicit,
  ];
}

export function groundedPhoneOptions(
  clause: string,
  target: ShoppingPlan['targets'][number],
  referenced = false,
  suggested = false
) {
  const options = parseRequestedPhoneOptions(clause);
  const evidenced = readPhoneOptionEvidence(
    clause,
    target,
    referenced,
    suggested
  );
  const colors = groundedColors(clause, options.colors, target.colors);
  return {
    ...options,
    storage: options.storage.length ? options.storage : evidenced.storage,
    colors: colors.length ? colors : evidenced.colors,
    conditions: options.conditions.length
      ? options.conditions
      : (verifiedConditionExclusion(clause, target)?.conditions ??
        evidenced.conditions),
  };
}
