import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { recoveryCandidates } from './bind-recovery-decision';
import { resolveShoppingAction } from './resolve-shopping-action';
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
  const targets = recoveryCandidates(brief, prior);
  if (targets.length !== 1) return;
  const priority = brief.action === 'stock' ? 'stock' : 'price';
  const resolved = resolveShoppingAction(
    {
      intent: 'lookup',
      targets,
      priority,
      budget: null,
      clearBudget: true,
      continuesDecision: true,
    },
    text,
    currency,
    prior
  );
  const selection = resolved?.query[0];
  if (!resolved || !selection || selection.unverifiedRequirements) return;
  const index = resolved.plan.targets[0].reference;
  state.coaching.pendingLookup = priority;
  if (index !== undefined && prior?.targets[index]) {
    // Split a shared limit before changing one side of a comparison.
    state.targets = prior.targets.map((item, i) =>
      i === index
        ? selection
        : { ...item, budget: item.budget ?? prior.budget ?? undefined }
    );
    state.focusedIndex = index;
    const { pins } = selectionPins(resolved.plan, prior, resolved.query, true);
    state.selectedSkus = prior.selectedSkus?.map((sku, i) =>
      i === index ? pins[0] : sku
    );
    state.productIds = prior.productIds;
    state.displayed = prior.displayed;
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
