import { stripTerminalCatalogAlternative } from '@/app/api/chat/fast-catalog-alternative';
import { getPhoneLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { isPhoneOptionOnlyText } from '@/app/api/chat/is-phone-option-only-text';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { catalogAlternativeSubject } from '@/app/api/chat/starts-fresh-catalog-search';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';

const PREFERENCE =
  /^(?:(?:i|we)\s+(?:only\s+)?(?:want|need|prefer|would\s+(?:like|prefer))\b|.+\bwould\s+(?:suit\s+(?:me|us)|work\s+for\s+(?:me|us)|be\s+(?:fine|enough|ideal|best))\b)/i;

export function readPhoneOptionEvidence(
  clause: string,
  target: ShoppingPlan['targets'][number],
  referenced = false
) {
  // A reference identifies the phone. Only accept unquoted changes from
  // a direct shopping subject consisting entirely of configuration options.
  const attached = referenced && requestedOptions(clause);
  if (attached) {
    return {
      storage: target.storage.filter((v) => attached.storage.includes(v)),
      colors: target.colors.filter((v) => attached.colors.includes(v)),
      conditions: target.conditions.filter((v) =>
        attached.conditions.includes(v)
      ),
    };
  }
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

function requestedOptions(clause: string, whole = false) {
  const subject =
    getPhoneLookupSubject(clause)?.value ?? catalogAlternativeSubject(clause);
  if (
    !subject ||
    (whole && !phoneOptionWords(clause).endsWith(phoneOptionWords(subject)))
  )
    return;
  const request = stripTerminalCatalogAlternative(subject);
  if (!isPhoneOptionOnlyText(omitPhoneOptions(request))) return;
  return parseRequestedPhoneOptions(request);
}

// When the planner is unavailable, only a complete configuration question
// for one active device can be resolved without guessing the subject.
export function explicitPhoneRefinement(latest: string, model: string) {
  const options = requestedOptions(latest, true);
  if (!options) return;
  const { storage, conditions, colors } = options;
  if (!storage.length && !conditions.length && !colors.length) return;
  const result = shoppingPlanSchema.safeParse({
    intent: 'lookup',
    targets: [{ model, storage, colors, conditions, reference: 0 }],
    budget: null,
    priority: 'stock',
  });
  return result.success ? result.data : undefined;
}
