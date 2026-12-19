import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { advanceCoaching } from './advance-coaching';
import { decisionGuidance } from './decision-guidance';
import { executeShoppingAction } from './execute-shopping-action';
import { spendingAnswer } from './read-shopping-amounts';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import { admitShoppingTurn } from './request-shopping-decision';
import type { shoppingCheckpoint } from './shopping-checkpoint';
import { hasPendingReceipt } from './shopping-checkpoint';

export async function resumePendingBudget(input: {
  last: OgabasseyChatTurn;
  saved: ShoppingState;
  tenant: AgenticChatTenant;
  deadlineMs: number;
  signal: AbortSignal;
  store: ReturnType<typeof shoppingCheckpoint>;
  onDecision?: (intent: ShoppingPlan['intent']) => void;
}) {
  const { saved, tenant, signal, last, deadlineMs, store } = input;
  // A spending slot must be bound to the question this store actually asked.
  if (
    saved.coaching?.missingDecisionInput !== 'budget' ||
    !hasPendingReceipt(saved)
  )
    return;
  const amount = spendingAnswer(
    last.content,
    tenant.currencyCode,
    saved.coaching.pendingExclusive
  );
  if (!amount) return;
  if (saved.coaching.pendingLookup && saved.targets[saved.focusedIndex ?? 0]) {
    const priority = saved.coaching.pendingLookup;
    if (priority === 'compare' || priority === 'recommend') {
      input.onDecision?.(priority);
      const resolved: ShoppingState = {
        ...saved,
        budget: amount,
        coaching: undefined,
      };
      const result = await executeShoppingAction(
        {
          tenant,
          deadlineMs,
          signal,
          messages: [last],
          prior: resolved,
          requireListingIds: true,
        },
        {
          intent: priority,
          priority: saved.coaching.priority,
          researchFocus: saved.coaching.researchFocus,
          buyingGoal: saved.coaching.buyingGoal,
          budget: amount,
          targets: saved.targets.map(({ model }, reference) => ({
            model,
            reference,
            storage: [],
            conditions: [],
            colors: [],
          })),
        },
        await admitShoppingTurn(tenant, signal, deadlineMs)
      );
      if (signal.aborted) return null;
      const state = {
        ...(result?.state ?? resolved),
        budget: amount,
        journey: saved.journey,
      };
      return {
        state,
        checkpoint: await store.write(state),
        reply: result?.reply ?? {
          events: [],
          unavailable: true,
          text: 'I couldn’t recheck those choices. Your preferences are saved.',
        },
      };
    }
    const index = saved.focusedIndex ?? 0;
    const comparison = saved.targets.length > 1;
    const resolved: ShoppingState = {
      ...saved,
      targets: comparison
        ? saved.targets.map((item, i) =>
            i === index ? { ...item, budget: amount } : item
          )
        : saved.targets,
      budget: comparison ? null : amount,
      coaching: undefined,
    };
    input.onDecision?.('recheck');
    const checked = await recheckShoppingSelection({
      tenant,
      deadlineMs,
      signal,
      messages: [last],
      prior: resolved,
      requiredProductId: saved.coaching.pendingProductId,
      plan: {
        intent: 'recheck',
        readAnchor: 'saved',
        selectionIndex: index,
        priority,
        targets: [],
        budget: null,
      },
    });
    if (signal.aborted) return null;
    const state: ShoppingState = {
      ...(checked?.state ?? resolved),
      budget: resolved.budget,
      journey: resolved.journey,
    };
    return {
      state,
      checkpoint: await store.write(state),
      reply: checked?.reply ?? {
        events: [],
        unavailable: true,
        text: 'I couldn’t verify that item just now. Your choice and spending limit are saved.',
      },
    };
  }
  const plan = {
    intent: 'clarify' as const,
    priority: null,
    targets: [],
    budget: amount,
    continuesDecision: true,
  };
  const { state, question, criteria } = advanceCoaching(plan, 'budget', saved, {
    budget: amount,
    options: {},
  });
  const text = decisionGuidance({ ...plan, ...criteria }, question);
  return {
    state,
    reply: { events: [], text },
    checkpoint: await store.write(state, text),
  };
}
