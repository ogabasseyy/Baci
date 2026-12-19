import { advanceCoaching } from './advance-coaching';
import { executeShoppingAction } from './execute-shopping-action';
import { decisionCriteria } from './resolve-shopping-action';
import { decisionEvidence, shoppingBrief } from './shopping-evidence';
import { suspendCatalogueAction } from './suspend-shopping-lookup';
import 'server-only';
import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { isStorefrontShoppingAcknowledgement } from '@baci/shared/storefront';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { tryFastCatalogChat } from '@/app/api/chat/fast-catalog-flow';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { OGABASSEY_NEGOTIATION } from '@/app/api/chat/ogabassey-model-providers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { budgetClarification, decisionGuidance } from './decision-guidance';
import { discoveryChoices } from './discovery-choices';
import { independentChoice } from './independent-choice';
import { merchantJourney } from './merchant-journey';
import { paymentPreference } from './payment-preference';
import { pendingContact } from './pending-contact';
import { phoneInspectionAdvice } from './phone-inspection-advice';
import { canInterpret } from './public-shopping-scope';
import { spendingAnswer } from './read-shopping-amounts';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import {
  admitShoppingTurn,
  requestShoppingDecision,
} from './request-shopping-decision';
import { resolveFocusedPhone } from './resolve-focused-phone';
import { santaLetterReply } from './santa-letter-reply';
import { serviceGuidance } from './service-guidance';
import { featureQuestion, missingFeature } from './shopping-advice';
import { hasPendingReceipt, shoppingCheckpoint } from './shopping-checkpoint';
import { shoppingProvider } from './shopping-provider';
import { shoppingTurnContext } from './shopping-turn-context';
export type ServiceIntent = keyof typeof serviceGuidance;
type ShoppingReply = {
  showWriter?: boolean;
  service?: ServiceIntent;
  reply: FastCatalogReply;
  state?: ShoppingState;
  checkpoint?: string;
};
export async function orchestrateShoppingTurn(input: {
  channelExchange?: OgabasseyChatTurn[];
  channelAllowsInterpretation?: boolean;
  santaLetters?: boolean;
  tenant: AgenticChatTenant;
  messages: OgabasseyChatTurn[];
  prior?: ShoppingState;
  checkpoint?: string;
  conversationId?: number;
  onDecision?: (intent: ShoppingPlan['intent']) => void;
  deadlineMs: number;
  signal: AbortSignal;
}): Promise<ShoppingReply | null> {
  const { tenant, signal, deadlineMs } = input;
  const previous = input.messages.at(-2);
  // A filtered transcript cannot promote a previous shopper event to current.
  if (input.messages.at(-1)?.role !== 'user' || pendingContact(input.messages))
    return null;
  const context = shoppingTurnContext(input.messages);
  const { messages, isolated } = context;
  const exchange = input.channelExchange ?? context.exchange;
  const admissionMessages = input.channelExchange ?? context.admissionMessages;
  const last = messages.at(-1);
  if (
    last?.role !== 'user' ||
    signal.aborted ||
    Date.now() >= deadlineMs ||
    isStorefrontShoppingAcknowledgement(last.content)
  )
    return null;
  const store = shoppingCheckpoint(tenant.merchantId, input.conversationId);

  const legacy = input.prior?.checkpoint ? undefined : input.prior;
  const prompt =
    exchange[0]?.role === 'assistant' ? exchange[0].content : undefined;
  // Legacy preferences are not receipts for a question asked by this store.
  const preferences = legacy?.coaching?.missingDecisionInput
    ? {
        ...legacy,
        coaching: { ...legacy.coaching, missingDecisionInput: undefined },
      }
    : legacy;
  // Keep the checkout transcript isolated. Only a server snapshot scoped to
  // this storefront/conversation can carry product preferences across it.
  const saved = input.checkpoint
    ? await store.read(
        input.checkpoint,
        exchange.length === (prompt === undefined ? 1 : 2) ? prompt : ''
      )
    : isolated
      ? undefined
      : preferences;
  if (signal.aborted) return null;
  // A bare number has a unit only if this store actually asked the
  // spending question. Consume it here, before any provider or PII guess.
  if (
    saved?.coaching?.missingDecisionInput === 'budget' &&
    hasPendingReceipt(saved) &&
    (!isolated || (prompt !== undefined && exchange.length === 2))
  ) {
    const amount = spendingAnswer(last.content, tenant.currencyCode);
    if (amount) {
      if (
        saved.coaching.pendingLookup &&
        saved.targets[saved.focusedIndex ?? 0]
      ) {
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
      const { state, question, criteria } = advanceCoaching(
        plan,
        'budget',
        saved,
        { budget: amount, options: {} }
      );
      const text = decisionGuidance({ ...plan, ...criteria }, question);
      return {
        state,
        reply: { events: [], text },
        checkpoint: await store.write(state, text),
      };
    }
  }
  if (classifyOgabasseyChatTurn(last).currentPersonal) return null;
  const focused =
    !isolated &&
    input.conversationId === undefined &&
    previous?.role === 'assistant'
      ? await resolveFocusedPhone(
          tenant.merchantId,
          previous.content,
          saved,
          signal
        )
      : saved;
  if (signal.aborted) return null;
  const prior =
    focused && saved?.journey && focused !== saved
      ? { ...focused, journey: saved.journey }
      : (focused ?? saved);
  const retainChoice = async () => ({
    state: prior,
    checkpoint:
      prior && prior !== saved
        ? await store.write(prior)
        : prior
          ? input.checkpoint
          : undefined,
  });
  const santaPhase =
    input.santaLetters && tenant.merchantSlug === 'ogabassey'
      ? getSantaHolidayState().phase
      : 'off';
  const { admitted, plan, search } = await requestShoppingDecision({
    // Only a fresh, public storefront conversation may speculate on catalogue identifiers.
    prefetchPublicModels: !isolated && !input.checkpoint && !input.prior,
    santaPhase: santaPhase === 'off' ? undefined : santaPhase,
    tenant,
    signal,
    deadlineMs,
    // Preserve the shopping discussion alongside the saved choices. After a
    // privacy boundary, skip any trailing acknowledgement of the private turn.
    messages,
    allowInterpretation:
      input.channelAllowsInterpretation !== false &&
      canInterpret(input.messages),
    admissionMessages,
    prior,
  });
  if (signal.aborted) return null;
  if (
    (!plan || plan.intent === 'clarify') &&
    missingFeature(shoppingProvider.advice())
  ) {
    input.onDecision?.('clarify');
    return {
      reply: { events: [], text: featureQuestion },
      ...(await retainChoice()),
    };
  }
  if (plan) {
    input.onDecision?.(plan.intent);
    if (
      tenant.merchantSlug !== 'ogabassey' &&
      ![
        'lookup',
        'compare',
        'recommend',
        'recheck',
        'clarify',
        'advice',
        'discover',
        'handoff',
      ].includes(plan.intent)
    )
      return null;
    // A failed configuration edit must be handled before creating a
    // clarification receipt. Never suspend the stale saved selection.
    if (
      focused === null &&
      plan.intent !== 'advice' &&
      !independentChoice(saved, previous, plan) &&
      (plan.intent === 'recheck' ||
        (plan.intent === 'clarify' && plan.needsBudget) ||
        plan.targets.some(
          (target) =>
            target.reference !== undefined ||
            ('anchor' in target && target.anchor !== 'named')
        ))
    )
      return {
        reply: {
          events: [],
          text: 'I couldn’t verify the selected option. Please reopen Options to check the current choices.',
        },
        state: saved,
        checkpoint: input.checkpoint,
      };
    if (
      santaPhase !== 'off' &&
      plan.intent === 'offer' &&
      'santaLetter' in plan
    ) {
      const decision = santaLetterPlan.safeParse(plan.santaLetter);
      const { phase } = getSantaHolidayState();
      if (decision.success && phase === santaPhase) {
        const { text, showWriter } = santaLetterReply(decision.data, phase);
        return {
          showWriter,
          reply: { text, events: [] },
          ...(await retainChoice()),
        };
      }
    }
    if (
      plan.intent === 'clarify' &&
      plan.missingDecisionInput &&
      !plan.targets.length
    ) {
      const evidence = decisionEvidence(
        last.content,
        tenant.currencyCode,
        prior,
        plan.budget
      );
      // Use the same receipt-backed pending question as every coaching
      // turn. A replacement ceiling invalidates any previous limit.
      const replacingLimit = plan.needsBudget === true;
      const objective = shoppingProvider.advice()?.action;
      if (objective === 'recommend' || objective === 'compare')
        evidence.objective = objective;
      const brief = replacingLimit
        ? shoppingBrief(
            last.content,
            tenant.currencyCode,
            shoppingProvider.advice(),
            prior
          )
        : undefined;
      // Keep referential operands, but never restore preferences from a
      // separate purchase when the spending question is answered.
      const independent =
        plan.continuesDecision === false &&
        brief?.models.length &&
        !brief.mixed &&
        !brief.subject;
      const contextPrior = independent ? undefined : prior;
      const { state, question, criteria } = advanceCoaching(
        plan,
        plan.missingDecisionInput,
        contextPrior,
        evidence
      );
      if (brief && question === 'budget' && state.coaching) {
        suspendCatalogueAction(
          state,
          brief,
          contextPrior,
          last.content,
          tenant.currencyCode
        );
      }
      if (prior?.journey) state.journey = prior.journey;
      const text = replacingLimit
        ? budgetClarification(tenant.currencyCode)
        : decisionGuidance({ ...plan, ...criteria }, question);
      return {
        reply: { events: [], text },
        state,
        checkpoint: await store.write(state, text),
      };
    }
    if (plan.intent === 'clarify' && plan.unverifiedRequirements) {
      return {
        reply: {
          events: [],
          text: 'I can’t verify that exact requirement from the catalogue. Would you like store support to check it before you buy?',
        },
        ...(await retainChoice()),
      };
    }
    if (plan.intent === 'clarify' && prior?.journey && !prior.targets.length) {
      const text =
        'Are you choosing a payment plan or deciding which device to buy?';
      return { reply: { events: [], text }, ...(await retainChoice()) };
    }
    if (Object.hasOwn(serviceGuidance, plan.intent)) {
      const service = plan.intent as ServiceIntent;
      const walletActivity =
        service === 'payment_help' &&
        plan.paymentQuestion === 'wallet_activity' &&
        tenant.merchantSlug === 'ogabassey';
      if (!walletActivity && service === 'payment_help' && plan.journey) {
        const state = paymentPreference(plan.journey, prior);
        const [text, checkpoint] = await Promise.all([
          merchantJourney(tenant, state.journey, signal),
          store.write(state),
        ]);
        return { service, state, checkpoint, reply: { text, events: [] } };
      }
      const text = walletActivity
        ? 'Sign in and open Wallet at https://ogabassey.com/wallet to see your balance and Recent Transactions. Keep payment details out of chat.'
        : service === 'handoff' && tenant.merchantSlug !== 'ogabassey'
          ? 'Please contact this store’s support team.'
          : serviceGuidance[service];
      return {
        service,
        reply: { events: [], text },
        ...(await retainChoice()),
      };
    }
    if (['other', 'support', 'cart', 'offer'].includes(plan.intent))
      return null;
  } else if (
    resolveOgabasseyCommerceContext(messages).guarded ||
    OGABASSEY_NEGOTIATION.test(last.content)
  )
    return null;
  if (!plan) {
    // Provider failure and admission refusal are not new customer choices.
    // The channel can still serve an independent, first-turn catalog lookup.
    if (!prior) return null;
    return {
      ...(await retainChoice()),
      reply: {
        events: [],
        unavailable: true,
        text: 'I couldn’t check that just now. I’ve kept your previous choices. Please try again.',
      },
    };
  }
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
      continuingBudget: plan.clearBudget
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
    const continued =
      plan.continuesDecision && prior?.coaching
        ? {
            ...updated,
            coaching: updated.coaching && {
              ...updated.coaching,
              missingDecisionInput: undefined,
            },
          }
        : prior && plan.clearBudget
          ? { ...prior, budget: null }
          : prior;
    const state = discoveryChoices(reply, continued, plan.continuesDecision);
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
