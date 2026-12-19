import type z from 'zod';
import type { proposedActionSchema } from '@/schemas/ekaette-proposed-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { appliesToBudgetTarget } from './preserve-shopping-budgets';
import { candidateLabel, type shoppingBrief } from './shopping-evidence';
import { suggestedPhoneTarget } from './suggested-phone-target';

type Proposal = z.output<typeof proposedActionSchema>;
type Target = Proposal['targets'][number];
type Brief = ReturnType<typeof shoppingBrief>;

// Build the complete candidate set from Baci's frame. Never merge a
// provider's proposed edits, monetary values or product IDs into memory.
export function recoveryCandidates(
  brief: Brief,
  prior?: ShoppingState
): Target[] {
  if (brief.models.length) {
    const named: Target[] = brief.models.map((model, i) => ({
      anchor: 'named',
      ...(brief.selections?.[i] ?? brief.options),
      ...(brief.clear ? { clear: brief.clear } : {}),
      model,
    }));
    if (!brief.mixed) return named;
    const { storage, colors, conditions, clear } = brief.mixed.options;
    const saved = referencedCandidates(
      { ...brief, options: { storage, colors, conditions }, clear },
      prior
    );
    if (saved.length !== 1) return [];
    return brief.mixed.referenceFirst
      ? [...saved, ...named]
      : [...named, ...saved];
  }
  return referencedCandidates(brief, prior);
}

function referencedCandidates(brief: Brief, prior?: ShoppingState): Target[] {
  const pickIndex = prior?.suggestion?.index;
  if (brief.subject === 'recommendation') {
    const pick = suggestedPhoneTarget(prior, pickIndex);
    if (!pick) return [];
    return [
      {
        anchor: 'recommendation',
        reference: pickIndex,
        model: pick.model,
        storage:
          brief.options.storage.length || brief.clear?.includes('storage')
            ? brief.options.storage
            : pick.storage,
        ...(brief.clear ? { clear: brief.clear } : {}),
        colors: brief.options.colors,
        conditions: brief.options.conditions,
        reuse: (['storage', 'conditions'] as const).filter(
          (axis) => !brief.clear?.includes(axis)
        ),
      },
    ];
  }
  if (!prior) return [];
  const selected =
    brief.subject === 'first' || brief.subject === 'original'
      ? 0
      : brief.subject === 'second'
        ? 1
        : undefined;
  const group = brief.action === 'compare' || brief.action === 'recommend';
  const focus = selected ?? (group ? undefined : prior.focusedIndex);
  const items = prior.displayed?.length ? prior.displayed : prior.targets;
  if (
    focus === undefined &&
    ((!group && items.length !== 1) || items.length > 2)
  )
    return [];
  return items.flatMap((item, reference): Target[] =>
    item && (focus === undefined || reference === focus)
      ? [
          {
            anchor: 'saved',
            reference,
            model: item.model,
            ...brief.options,
            ...(brief.clear ? { clear: brief.clear } : {}),
          },
        ]
      : []
  );
}

export function recoveryScope(brief: Brief, prior?: ShoppingState) {
  // Slot references are usable only inside their own product family.
  // An explicit reset takes precedence over a pending question.
  const previousCategory =
    prior?.coaching?.category ??
    (prior?.targets.length || prior?.displayed?.length ? 'phones' : undefined);
  const compatible =
    !brief.category || !previousCategory || brief.category === previousCategory;
  return { previousCategory, compatible };
}

export function bindRecoveryDecision(
  proposal: Proposal,
  brief: Brief,
  prior?: ShoppingState
): Proposal & { technicalTopic?: Brief['topic'] } {
  const { previousCategory, compatible } = recoveryScope(brief, prior);
  // A question about a named item's price or stock owns an independent
  // lookup when the planner resets. A shortlist is a different operation.
  const independentLookup =
    proposal.continuesDecision === false &&
    (brief.action === 'price' || brief.action === 'stock') &&
    brief.models.length > 0 &&
    !brief.subject;
  const slot = prior?.coaching?.missingDecisionInput;
  const answersSlot =
    (slot === 'candidates' && brief.models.length > 0) ||
    (slot === 'budget' && !!brief.budget) ||
    ((slot === 'use' || slot === 'priority') && !!brief.priority);
  const continuing =
    !independentLookup &&
    compatible &&
    (answersSlot ||
      !!brief.withdrawal ||
      !!brief.clear?.length ||
      !!brief.subject ||
      (proposal.continuesDecision !== false &&
        (proposal.continuesDecision === true || !!slot)));
  const targets = recoveryCandidates(
    brief,
    continuing && (!previousCategory || previousCategory === 'phones')
      ? prior
      : undefined
  );
  if (brief.targetBudgets && targets.length === brief.targetBudgets.length) {
    for (const [index, target] of targets.entries()) {
      const limit = brief.targetBudgets[index];
      if (limit) target.budget = limit;
    }
  }
  const withdrawal = brief.withdrawal;
  if (withdrawal && withdrawal !== 'all') {
    for (const [index, target] of targets.entries()) {
      if (appliesToBudgetTarget(withdrawal, target, index, prior))
        target.budget = null;
    }
  }
  const budget = brief.budget ?? null;
  const priority =
    brief.action === 'price' || brief.action === 'stock'
      ? brief.action
      : brief.priority === 'value'
        ? 'price'
        : (brief.priority ?? proposal.priority);
  const continuesDecision =
    continuing &&
    !!(
      prior?.budget ||
      prior?.coaching ||
      prior?.displayed?.some(Boolean) ||
      prior?.targets.length
    );
  const context = {
    ...(withdrawal === 'all' ? { clearBudget: true } : {}),
    priority,
    budget,
    continuesDecision,
    researchFocus: proposal.researchFocus,
    unverifiedRequirements: brief.requiresOptionClarification || undefined,
    ...(!targets.length && continuesDecision && brief.clear
      ? { clearRequirements: brief.clear }
      : {}),
  };
  if (brief.requiresBudgetClarification)
    return {
      ...context,
      buyingGoal:
        brief.action === 'recommend' ? proposal.buyingGoal : undefined,
      intent: 'clarify',
      targets: [],
      budget: null,
      priority:
        brief.action === 'price' || brief.action === 'stock' ? null : priority,
      requirements: brief.options,
      missingDecisionInput: 'budget',
      needsBudget: true,
    };
  if (brief.requiresOptionClarification)
    return { ...context, intent: 'clarify', targets: [] };
  // Browsing a catalogue is distinct from deciding between products.
  // A saved reference or an explicit goal always owns its own turn.
  if (
    brief.category &&
    !brief.models.length &&
    !brief.subject &&
    (brief.action === 'price' ||
      brief.action === 'stock' ||
      (brief.action === 'clarify' && !continuesDecision))
  )
    return {
      intent: 'discover',
      ...(withdrawal === 'all' ? { clearBudget: true } : {}),
      targets: [],
      budget,
      priority: null,
      continuesDecision,
      requirements: brief.options,
      ...(continuesDecision && brief.clear
        ? { clearRequirements: brief.clear }
        : {}),
    };
  if (brief.action === 'inspection' && proposal.checks?.length)
    return {
      intent: 'advice',
      targets: [],
      checks: proposal.checks,
      priority,
      budget: null,
      practicalAdvice: proposal.practicalAdvice,
    };
  if (!targets.length || (brief.action === 'compare' && targets.length !== 2)) {
    if (
      proposal.intent === 'clarify' &&
      !proposal.targets.length &&
      !proposal.budget &&
      !brief.budget &&
      proposal.missingDecisionInput &&
      !prior
    )
      return {
        intent: 'clarify',
        targets: [],
        priority,
        researchFocus: proposal.researchFocus,
        budget: null,
        missingDecisionInput: proposal.missingDecisionInput,
        ...(Object.values(brief.options).some((o) => o.length)
          ? { requirements: brief.options }
          : {}),
      };
    return {
      ...context,
      intent: 'clarify',
      targets: [],
      requirements: brief.options,
      missingDecisionInput:
        brief.subject || brief.action === 'compare'
          ? 'candidates'
          : budget || (continuesDecision && prior?.budget)
            ? priority || (continuesDecision && prior?.coaching?.priority)
              ? 'candidates'
              : 'priority'
            : 'budget',
    };
  }
  const intent =
    brief.action === 'recommend' || brief.action === 'explain'
      ? 'recommend'
      : brief.action === 'compare' || targets.length === 2
        ? 'compare'
        : 'lookup';
  // Positional advice is meaningful only in precisely this order.
  const ordered =
    targets.length === proposal.targets.length &&
    targets.every(
      (item, i) =>
        candidateLabel(item.reference ?? i) === proposal.targets[i].model
    );
  return {
    ...context,
    intent,
    targets,
    technicalDiscussion: brief.action === 'technical' || undefined,
    ...(brief.action === 'technical' && brief.topic
      ? { technicalTopic: brief.topic }
      : {}),
    // Slots carry no evidence of which device is better. Rank on verified facts only.
    // A comparison of features needs the evidence ranking step. Generic
    // planner guidance would otherwise select a winner before that step.
    practicalAdvice:
      ordered && intent !== 'recommend' ? proposal.practicalAdvice : undefined,
    buyingGoal: intent === 'recommend' ? proposal.buyingGoal : undefined,
    unchangedSelection:
      intent === 'lookup' && proposal.unchangedSelection === true && ordered
        ? true
        : undefined,
  };
}
