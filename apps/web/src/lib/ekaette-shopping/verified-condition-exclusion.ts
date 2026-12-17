import { negatedPhoneSelections } from '@/app/api/chat/has-negated-phone-selection';
import { isPhoneOptionExcluded } from '@/app/api/chat/is-phone-option-excluded';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';

const conditions =
  shoppingPlanSchema.shape.targets.element.shape.conditions.element.options;

// An exclusion can be represented as a positive filter only for a closed
// catalogue dimension. Prove the exact complement and remove only the
// verified token from the unsupported-requirements check.
export function verifiedConditionExclusion(
  text: string,
  target: ShoppingPlan['targets'][number],
  prior?: readonly string[]
) {
  const evidence = target.optionEvidence?.conditions;
  if (!evidence || !target.conditions.length) return;
  const excluded = negatedPhoneSelections(text);
  if (excluded.length !== 1) return;
  const [match] = excluded;
  const [condition] = parsePhoneOptions(match[0]).conditions;
  if (!condition) return;
  const end = match.index + match[0].length;
  const prefix =
    text
      .slice(0, end)
      .split(/[.!?;]/u)
      .at(-1) ?? '';
  // A token inside a longer condition alias can mean something different
  // in context. Require one unambiguous condition in the enclosing clause.
  const operator = prefix.slice(0, -match[0].length).trim();
  if (
    !/^(?:(?:i|we)\s+)?(?:(?:do\s+not|don['’]t|never)\s+(?:want|need|take)|avoid|exclude|no|not|anything but)$/iu.test(
      operator
    )
  )
    return;
  const phrase = parsePhoneOptions(prefix).conditions;
  if (phrase.length !== 1 || phrase[0] !== condition) return;
  const cited = phoneOptionWords(evidence);
  if (
    !phoneOptionWords(text).includes(cited) ||
    !cited.includes(phoneOptionWords(prefix)) ||
    !/^\s*(?:[.!?;]|$)/u.test(text.slice(end))
  )
    return;
  const remainingConditions = conditions.filter((value) => value !== condition);
  if (
    target.conditions.length !== remainingConditions.length ||
    !remainingConditions.every((value) => target.conditions.includes(value))
  )
    return;
  // Any other excluded phrase may be a merchant-specific option. Never
  // clear the guard based on the built-in finish vocabulary alone.
  const rest = `${text.slice(0, end - prefix.length)} ${text.slice(end)}`;
  if (
    parsePhoneOptions(rest).conditions.length ||
    Array.from(rest.matchAll(/[\p{L}\p{N}]+/gu)).some((word) =>
      isPhoneOptionExcluded(rest.slice(0, word.index))
    )
  )
    return;
  return {
    conditions: prior?.length
      ? remainingConditions.filter((c) => prior.includes(c))
      : remainingConditions,
    remaining: rest,
  };
}
