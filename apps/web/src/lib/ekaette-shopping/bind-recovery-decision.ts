import type z from 'zod';
import type { proposedActionSchema } from '@/schemas/ekaette-proposed-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import type { shoppingBrief } from './shopping-evidence';
import { suggestedPhoneTarget } from './suggested-phone-target';

type Proposal = z.output<typeof proposedActionSchema>;

// The interpreter supplies the task. The model can reason about trade-offs
// but cannot manufacture monetary edits or choose the candidate universe.
export function bindRecoveryDecision(
  proposal: Proposal,
  brief: ReturnType<typeof shoppingBrief>,
  prior?: ShoppingState
): Proposal {
  const budget = brief.budget ?? null;
  const reference = prior?.suggestion?.index;
  const pick = suggestedPhoneTarget(prior, reference);
  if (
    pick &&
    brief.subject === 'recommendation' &&
    (brief.action === 'price' || brief.action === 'stock') &&
    !brief.models.length &&
    !brief.requiresOptionClarification &&
    !budget &&
    !brief.options.storage.length &&
    !brief.options.conditions.length &&
    !brief.options.colors.length &&
    proposal.intent === 'recommend' &&
    proposal.targets.every(
      (t) =>
        !t.storage.length &&
        !t.conditions.length &&
        !t.colors.length &&
        !t.clear?.length &&
        !t.excludeConditions?.length
    )
  ) {
    // An explicit reference to the recommendation reads its exact tier.
    // The resolver revalidates this against the saved model and selection.
    return {
      intent: 'lookup',
      budget: null,
      priority: brief.action,
      targets: [
        {
          anchor: 'recommendation',
          model: pick.model,
          reference,
          storage: pick.storage,
          colors: [],
          conditions: [],
          reuse: ['storage', 'conditions'],
        },
      ],
    };
  }
  const targets = proposal.targets.map(({ budget: _limit, ...item }) => item);
  const unbound = targets.some((t) =>
    t.anchor === 'named'
      ? !brief.models.includes(t.model.toLowerCase())
      : !prior?.targets.length && !prior?.displayed?.length
  );
  const emptyDecision =
    brief.action === 'recommend' &&
    !brief.models.length &&
    !prior?.targets.length &&
    !prior?.displayed?.length &&
    (proposal.intent !== 'clarify' || (!!proposal.budget && !budget));
  if (emptyDecision || unbound) {
    const priority =
      brief.priority === 'value'
        ? 'price'
        : (brief.priority ?? proposal.priority);
    return {
      intent: 'clarify',
      priority,
      targets: [],
      budget,
      missingDecisionInput:
        budget || (proposal.continuesDecision && prior?.budget)
          ? priority || prior?.coaching?.priority
            ? 'candidates'
            : 'priority'
          : 'budget',
      continuesDecision: proposal.continuesDecision,
      requirements: brief.options,
      unverifiedRequirements: brief.requiresOptionClarification,
      researchFocus: proposal.researchFocus,
    };
  }
  return { ...proposal, budget, clearBudget: undefined, targets };
}
