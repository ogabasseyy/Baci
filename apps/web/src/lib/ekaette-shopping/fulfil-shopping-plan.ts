import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { tryFastCatalogChat } from '@/app/api/chat/fast-catalog-flow';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { advanceCoaching } from './advance-coaching';
import { decisionGuidance } from './decision-guidance';
import { discoveryChoices } from './discovery-choices';
import { executeShoppingAction } from './execute-shopping-action';
import { phoneInspectionAdvice } from './phone-inspection-advice';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import type { requestShoppingDecision } from './request-shopping-decision';
import { decisionCriteria } from './resolve-shopping-action';
import type { shoppingCheckpoint } from './shopping-checkpoint';
import { decisionEvidence } from './shopping-evidence';
import type { ShoppingReply } from './shopping-reply';

// Apply the resolved decision, then save only the offers that actually
// reached the shopper. No provider can change the stored choice directly.
export async function fulfilShoppingPlan(input: {
  plan: ShoppingAction;
  prior?: ShoppingState;
  last: OgabasseyChatTurn;
  tenant: AgenticChatTenant;
  messages: OgabasseyChatTurn[];
  store: ReturnType<typeof shoppingCheckpoint>;
  deadlineMs: number;
  signal: AbortSignal;
  search: Awaited<ReturnType<typeof requestShoppingDecision>>['search'];
  admitted: boolean;
  retainChoice: () => Promise<Pick<ShoppingReply, 'state' | 'checkpoint'>>;
}): Promise<ShoppingReply | null> {
  const {
    plan,
    prior,
    last,
    tenant,
    messages,
    store,
    deadlineMs,
    signal,
    search,
    admitted,
    retainChoice,
  } = input;
  if (plan.intent === 'discover') {
    // Discovery and clarification advance the same decision. Resolve
    // corrections before checking whether the connector can honor them.
    const evidence = decisionEvidence(
      last.content,
      tenant.currencyCode,
      prior,
      plan.budget
    );
    const {
      state: updated,
      question,
      criteria,
    } = advanceCoaching(
      { ...plan, budget: plan.budget ?? evidence.budget ?? null },
      'candidates',
      prior,
      evidence
    );
    const retained = updated.coaching;
    if (
      question === 'budget' ||
      retained?.unverifiedRequirements ||
      retained?.pendingAxes?.length ||
      Object.values(retained?.requirements ?? {}).some(
        (values) => values?.length
      )
    ) {
      const text =
        question === 'budget'
          ? decisionGuidance({ ...plan, ...criteria }, question)
          : 'Which model should I check? I need to verify your exact configuration before showing matching options.';
      return {
        reply: { events: [], text },
        state: updated,
        checkpoint: await store.write(updated, text),
      };
    }
    const reply = await tryFastCatalogChat({
      // An explicit null prevents historical messages from restoring a
      // limit the reducer removed when the item family changed.
      continuingBudget:
        plan.clearBudget ||
        (plan.continuesDecision && prior?.budget && !updated.budget)
          ? null
          : plan.continuesDecision
            ? (updated.budget ?? undefined)
            : undefined,
      tenant,
      messages,
      signal,
      cartCardsEnabled: false,
    });
    // No connector claimed this standalone search. A channel catalogue
    // can still resolve it without losing a decision or relaxing a limit.
    if (
      !reply &&
      !plan.continuesDecision &&
      !updated.budget &&
      !retained?.unverifiedRequirements &&
      !retained?.pendingAxes?.length &&
      !Object.values(retained?.requirements ?? {}).some(
        (values) => values?.length
      )
    )
      return null;
    if (!reply || reply.unavailable) {
      // This turn owns the lookup, including a failed result. Returning
      // null would retry through an unrelated path without the saved cap.
      const state = {
        ...updated,
        coaching: updated.coaching && {
          ...updated.coaching,
          missingDecisionInput: undefined,
        },
      };
      if (!reply) {
        return {
          state,
          checkpoint: await store.write(state),
          reply: {
            events: [],
            text: 'Which product or model should I look for? I’ve kept your shopping preferences.',
          },
        };
      }
      return {
        state,
        checkpoint: await store.write(state),
        reply: {
          unavailable: true,
          events: [],
          text: 'I couldn’t check those listings just now. I’ve kept your choices. Please try again.',
        },
      };
    }
    // The connector only supplies the displayed products. Consume the
    // reduced requirements once, and never reconstruct them from prior.
    const state = discoveryChoices(
      reply,
      {
        ...updated,
        coaching: updated.coaching && {
          ...updated.coaching,
          missingDecisionInput: undefined,
        },
      },
      plan.continuesDecision
    );
    if (!state) return { reply };
    return { reply, state, checkpoint: await store.write(state) };
  }
  let result: ShoppingReply | null;
  if (plan.intent === 'advice') {
    if (!plan.checks?.length) return null;
    result = {
      reply: {
        events: [],
        text: phoneInspectionAdvice(plan.checks, plan.practicalAdvice),
      },
      state: prior,
    };
  } else if (plan.intent === 'recheck') {
    result = await recheckShoppingSelection({
      tenant,
      signal,
      deadlineMs,
      messages,
      prior,
      plan,
    });
  } else if (['lookup', 'compare', 'recommend'].includes(plan.intent)) {
    result = await executeShoppingAction(
      { tenant, messages, deadlineMs, signal, prior, search },
      plan,
      admitted
    );
  } else if (plan.intent === 'clarify') {
    return {
      reply: { events: [], text: 'Which phone or configuration do you mean?' },
      ...(await retainChoice()),
    };
  } else {
    return null;
  }
  if (signal.aborted) return null;
  if (!result) return null;
  const accepted =
    result.state !== prior && !result.reply.unavailableConfiguration;
  if (prior?.journey)
    result.state = {
      version: 1,
      targets: [],
      budget: null,
      ...result.state,
      journey: prior.journey,
    };
  if (!result.state) return result;
  const next = result.state;
  const sameSelection =
    prior?.targets.length === next.targets.length &&
    next.targets.every(
      (target, index) => prior.targets[index].model === target.model
    );
  const chosenPriority = decisionCriteria(plan, prior).priority;
  const priority =
    accepted &&
    plan.targets.length === result.state.targets.length &&
    chosenPriority
      ? chosenPriority
      : sameSelection
        ? prior?.priority
        : undefined;
  if (priority) result.state = { ...result.state, priority };
  const checkpoint = await store.write(result.state);
  return checkpoint ? { ...result, checkpoint } : result;
}
