import { merchantLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { isChoiceReference } from '@/app/api/chat/get-phone-option-attachment';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { recoveryCandidates, recoveryScope } from './bind-recovery-decision';
import { resolveCatalogueAction } from './resolve-shopping-action';
import { selectionPins } from './selection-projection';
import type { shoppingBrief } from './shopping-evidence';

// A currency question suspends an already resolved lookup. The next reply
// supplies money only. Never ask a model to reconstruct the selection.
export function suspendShoppingLookup(
  state: ShoppingState,
  brief: ReturnType<typeof shoppingBrief>,
  prior: ShoppingState | undefined,
  text: string,
  currency: string
) {
  if (
    !state.coaching ||
    brief.requiresOptionClarification ||
    !['price', 'lookup', 'stock'].includes(brief.action)
  )
    return;
  // A new merchant product must never be treated as a pronoun for an old
  // phone, even if it belongs to an open-ended catalogue category.
  const { compatible, previousCategory } = recoveryScope(brief, prior);
  const scope =
    compatible && (!previousCategory || previousCategory === 'phones')
      ? prior
      : undefined;
  if (
    !brief.models.length &&
    (!scope ||
      (brief.category && brief.category !== 'phones') ||
      (!brief.subject &&
        !isChoiceReference(merchantLookupSubject(text, currency) ?? '')))
  )
    return;
  const targets = recoveryCandidates(brief, scope);
  if (targets.length !== 1) return;
  const priority = brief.action === 'stock' ? 'stock' : 'price';
  const result = resolveCatalogueAction(
    {
      intent: 'lookup',
      targets,
      priority,
      budget: null,
      clearBudget: true,
      continuesDecision: true,
    },
    scope,
    text,
    currency
  );
  if (!result) return;
  const { action: resolved, prior: bound } = result;
  const selection = resolved.query[0];
  if (!selection || selection.unverifiedRequirements) return;
  const index = resolved.plan.targets[0].reference;
  state.coaching.pendingLookup = priority;
  if (index !== undefined && bound?.targets[index]) {
    // Split a shared limit before changing one side of a comparison.
    state.targets = bound.targets.map((item, i) =>
      i === index
        ? selection
        : {
            ...item,
            budget: prior?.targets[i]?.budget ?? prior?.budget ?? undefined,
          }
    );
    state.focusedIndex = index;
    const { pins } = selectionPins(resolved.plan, bound, resolved.query, true);
    state.selectedSkus = bound.selectedSkus?.map((sku, i) =>
      i === index ? pins[0] : sku
    );
    state.productIds = bound.productIds;
    // Discovery and recommendation references identify a listing, not
    // just a model. Keep the binding inside the server-issued checkpoint.
    if (prior?.displayed || targets[0].anchor === 'recommendation' || pins[0]) {
      state.coaching.pendingProductId =
        bound.productIds?.[index] ?? pins[0]?.productId;
    }
    state.displayed = bound.displayed;
    return;
  }
  state.targets = [selection];
  delete state.displayed;
  delete state.productIds;
  delete state.selectedSkus;
  delete state.suggestion;
  delete state.focusedIndex;
  delete state.lowerStartingPriceIndex;
}
