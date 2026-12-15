import { fillMissingOptions } from '@/app/api/chat/fill-ogabassey-phone-options';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { isPhoneBuyingAdvice } from '@/app/api/chat/is-phone-buying-advice';
import type { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { readBatteryHealthIntent } from '@/app/api/chat/read-battery-health-intent';
import { OGABASSEY_USED_IPHONE_BATTERY_HEALTH } from '@/config/ogabassey-used-iphone-battery-health';
import {
  type ShoppingState,
  shoppingStateSchema,
} from '@/schemas/ekaette-shopping-state';

const IPHONE = /\biphones?\b/i;
const EXPLANATION =
  /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:explain\b|tell me (?:why|how)\b|why\b|what (?:does|affects|causes|should)\b|how (?:does|can|do)\b|(?:is|would)\b[^?]*\d+\s*(?:%|percent\b))/i;
const FOLLOW_UP =
  /\b(?:it|its|this|that|one)\b|^(?:(?:the )?battery[ -]+health[?!.\s]*$|and\b|what about\b)/i;

function updateSelectedPreferences(
  prior: ShoppingState,
  options: ReturnType<typeof parsePhoneOptions>,
  budgetChange: ShoppingState['budget'] | undefined
) {
  const [previous] = prior.targets;
  const { storage, colors, conditions } = fillMissingOptions(options, previous);
  const sameBudget =
    budgetChange === undefined ||
    (previous.budget == null &&
      budgetChange?.amount === prior.budget?.amount &&
      budgetChange?.currency === prior.budget?.currency &&
      budgetChange?.exclusive === prior.budget?.exclusive);
  const sameHardware =
    storage.length === previous.storage.length &&
    storage.every((value) => previous.storage.includes(value)) &&
    colors.length === previous.colors.length &&
    colors.every((value) => previous.colors.includes(value)) &&
    conditions.length === previous.conditions.length &&
    previous.conditions.every((value) => conditions.includes(value));
  if (sameBudget && sameHardware) return prior;
  // A changed preference needs a fresh catalog lookup on the next turn.
  return shoppingStateSchema.safeParse({
    version: prior.version,
    ...(sameHardware && prior.selectedSkus
      ? { selectedSkus: prior.selectedSkus, productIds: prior.productIds }
      : {}),
    budget: budgetChange === undefined ? prior.budget : budgetChange,
    targets: [
      {
        ...previous,
        storage,
        colors,
        conditions,
        ...(budgetChange === undefined ? {} : { budget: undefined }),
      },
    ],
  }).data;
}

export function readUsedIphoneBatteryGuidance(
  merchantSlug: string | null | undefined,
  question: string,
  prior: ShoppingState | undefined,
  models: ReturnType<typeof matchOgabasseyPhoneModels>,
  budgetChange?: ShoppingState['budget']
) {
  if (merchantSlug !== 'ogabassey') return;
  const intent = readBatteryHealthIntent(question);
  if (
    !intent ||
    EXPLANATION.test(question.trim()) ||
    isPhoneBuyingAdvice(question) ||
    hasNegatedPhoneSelection(question)
  )
    return;

  const [named] = models;
  const [previous] = prior?.targets ?? [];
  const sameTarget =
    prior?.targets.length === 1 &&
    (named
      ? named.model === previous?.model.toLowerCase()
      : intent === 'requirement' || FOLLOW_UP.test(question));
  const explicit = IPHONE.test(question);
  if (
    new Set(models.map(({ model }) => model)).size > 1 ||
    (named && !IPHONE.test(named.model)) ||
    (!explicit && !(sameTarget && previous && IPHONE.test(previous.model)))
  )
    return;

  const options = {
    ...parsePhoneOptions(question),
    // A finish changes only when the shopper attaches it to the phone choice.
    colors: parseRequestedPhoneOptions(question).colors,
  };
  const { conditions, storage, colors, cleared } = options;
  const selected = conditions.length
    ? conditions
    : sameTarget
      ? previous?.conditions
      : [];
  if (selected?.length !== 1 || selected[0] !== 'used') return;
  const retained =
    sameTarget && previous?.conditions.includes('used') ? prior : undefined;
  const batteryOnly =
    !named &&
    !storage.length &&
    !colors.length &&
    !conditions.length &&
    !cleared?.length &&
    budgetChange === undefined;
  const state =
    intent === 'question'
      ? retained && updateSelectedPreferences(retained, options, budgetChange)
      : retained && batteryOnly
        ? {
            ...retained,
            targets: [{ ...previous, unverifiedRequirements: true as const }],
          }
        : undefined;
  return {
    intent,
    state,
    text:
      intent === 'requirement'
        ? `I can’t confirm that a unit meets your battery health requirement. ${OGABASSEY_USED_IPHONE_BATTERY_HEALTH}`
        : OGABASSEY_USED_IPHONE_BATTERY_HEALTH,
  };
}
