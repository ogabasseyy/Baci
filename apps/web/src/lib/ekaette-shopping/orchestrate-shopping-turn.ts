import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { executeShoppingAction } from './execute-shopping-action';
import { safeShoppingConversation } from './public-shopping-scope';
import { decisionCriteria } from './resolve-shopping-action';
import { sameBudget } from './same-budget';
import { identifiers } from './shopping-action-identifiers';
import 'server-only';
import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { isStorefrontShoppingAcknowledgement } from '@baci/shared/storefront';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { tryFastCatalogChat } from '@/app/api/chat/fast-catalog-flow';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { publicQuestionProjection } from '@/app/api/chat/is-public-shopping-text';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { OGABASSEY_NEGOTIATION } from '@/app/api/chat/ogabassey-model-providers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { decisionGuidance } from './decision-guidance';
import { discoveryChoices, withdrawRequirements } from './discovery-choices';
import { independentChoice } from './independent-choice';
import { merchantJourney } from './merchant-journey';
import { paymentPreference } from './payment-preference';
import { pendingContact } from './pending-contact';
import { phoneInspectionAdvice } from './phone-inspection-advice';
import { readShoppingAmounts } from './read-shopping-amounts';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import { requestShoppingDecision } from './request-shopping-decision';
import { resolveFocusedPhone } from './resolve-focused-phone';
import { santaLetterReply } from './santa-letter-reply';
import { serviceGuidance } from './service-guidance';
import { shoppingCheckpoint } from './shopping-checkpoint';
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
  if (pendingContact(input.messages)) return null;
  const { messages, admissionMessages, exchange, isolated } =
    shoppingTurnContext(input.messages);
  const last = messages.at(-1);
  if (
    last?.role !== 'user' ||
    signal.aborted ||
    Date.now() >= deadlineMs ||
    classifyOgabasseyChatTurn(last).currentPersonal ||
    isStorefrontShoppingAcknowledgement(last.content)
  )
    return null;
  const store = shoppingCheckpoint(tenant.merchantId, input.conversationId);

  const legacy = input.prior?.checkpoint ? undefined : input.prior;
  // Keep the checkout transcript isolated. Only a server snapshot scoped to
  // this storefront/conversation can carry product preferences across it.
  const saved = input.checkpoint
    ? await store.read(input.checkpoint)
    : isolated
      ? undefined
      : legacy;
  if (signal.aborted) return null;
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
    admissionMessages,
    prior,
  });
  if (signal.aborted) return null;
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
      // A fresh, independent product request can start after a closed
      // workflow. A continuation must retain its entire disclosure context.
      const fresh =
        isolated &&
        !plan.continuesDecision &&
        !prior &&
        exchange[0]?.role === 'user' &&
        hasCatalogProductCue(last.content);
      if (!safeShoppingConversation(fresh ? [last] : exchange, prior, true)) {
        // A withdrawal needs no permission to store new evidence. Never
        // import new values or criteria from a restricted clarification.
        if (plan.continuesDecision && prior?.coaching) {
          const clear = plan.clearRequirements?.filter(
            (axis) => !plan.requirements?.[axis]?.length
          );
          const confirmBudget =
            !plan.clearBudget &&
            plan.budget &&
            !sameBudget(plan.budget, prior.budget);
          const previous = prior.coaching;
          const unresolved =
            plan.unitHealth === 'requirement'
              ? true
              : plan.unverifiedRequirements;
          const changedRequirement =
            unresolved !== undefined &&
            previous.unverifiedRequirements !== unresolved;
          const unconfirmedAxes = (
            ['storage', 'conditions', 'colors'] as const
          ).filter((axis) => {
            const values = plan.requirements?.[axis];
            const saved = previous.requirements?.[axis];
            return (
              values?.length && JSON.stringify(values) !== JSON.stringify(saved)
            );
          });
          if (
            changedRequirement ||
            confirmBudget ||
            plan.clearBudget ||
            clear?.length ||
            unconfirmedAxes.length
          ) {
            const coaching = withdrawRequirements(previous, [
              ...(clear ?? []),
              ...unconfirmedAxes,
            ]);
            if (changedRequirement)
              coaching.unverifiedRequirements = unresolved;
            if (unconfirmedAxes.length)
              coaching.pendingAxes = [
                ...new Set([
                  ...(coaching.pendingAxes ?? []),
                  ...unconfirmedAxes,
                ]),
              ];
            const state: ShoppingState = {
              ...prior,
              budget: confirmBudget || plan.clearBudget ? null : prior.budget,
              coaching: confirmBudget
                ? { ...coaching, missingDecisionInput: 'budget' }
                : coaching,
            };
            return {
              state,
              checkpoint: await store.write(state),
              reply: {
                events: [],
                text: decisionGuidance(
                  plan,
                  confirmBudget ? 'budget' : plan.missingDecisionInput
                ),
              },
            };
          }
        }
        return {
          reply: {
            events: [],
            text: decisionGuidance(plan, plan.missingDecisionInput),
          },
          ...(await retainChoice()),
        };
      }
      const previous = plan.continuesDecision ? prior?.coaching : undefined;
      const asked = plan.requirements;
      const retained = previous?.requirements;
      const evidence = identifiers(publicQuestionProjection(last.content), []);
      const requirements =
        asked || plan.clearRequirements?.length
          ? {
              storage:
                asked?.storage?.length &&
                asked.storage.every(
                  (size) =>
                    evidence.size(size) ||
                    (!previous?.pendingAxes?.includes('storage') &&
                      retained?.storage?.includes(size))
                )
                  ? asked.storage
                  : retained?.storage,
              colors:
                asked?.colors?.length &&
                asked.colors.every(
                  (color) =>
                    evidence.finish(color) ||
                    (!previous?.pendingAxes?.includes('colors') &&
                      retained?.colors?.includes(color))
                )
                  ? asked.colors
                  : retained?.colors,
              conditions:
                asked?.conditions?.length &&
                asked.conditions.every(
                  (condition) =>
                    evidence.finish(condition.replace('_', ' ')) ||
                    (!previous?.pendingAxes?.includes('conditions') &&
                      retained?.conditions?.includes(condition))
                )
                  ? asked.conditions
                  : retained?.conditions,
            }
          : retained;
      const priorLimit = previous ? (prior?.budget ?? null) : null;
      const validLimit =
        plan.budget &&
        plan.budget.currency === tenant.currencyCode &&
        (sameBudget(plan.budget, priorLimit) ||
          // The currency parser verifies local evidence. A provider-facing
          // projection has no authority over the merchant's currency.
          (readShoppingAmounts(last.content, tenant.currencyCode).has(
            plan.budget.amount
          ) &&
            (tenant.currencyCode !== 'NGN' ||
              (prior?.coaching?.missingDecisionInput === 'budget' &&
                /^[1-9]\d{4,7}$/u.test(last.content.trim())) ||
              readShoppingAmounts(
                publicQuestionProjection(last.content),
                tenant.currencyCode
              ).has(plan.budget.amount))));
      const budget = plan.clearBudget
        ? null
        : plan.budget
          ? validLimit
            ? plan.budget
            : null
          : priorLimit;
      const needsConfirmation = !plan.clearBudget && plan.budget && !validLimit;
      const pendingAxes = new Set(previous?.pendingAxes);
      for (const axis of ['storage', 'colors', 'conditions'] as const) {
        if (!asked?.[axis]?.length) continue;
        if (asked[axis] === requirements?.[axis]) pendingAxes.delete(axis);
        else pendingAxes.add(axis);
      }
      for (const axis of plan.clearRequirements ?? []) {
        if (asked?.[axis]?.length) continue;
        if (requirements) delete requirements[axis];
        pendingAxes.delete(axis);
      }
      const coaching = {
        ...(pendingAxes.size ? { pendingAxes: [...pendingAxes] } : {}),
        unverifiedRequirements:
          plan.unitHealth === 'requirement' ||
          (plan.unverifiedRequirements ??
            previous?.unverifiedRequirements ??
            false),
        ...(requirements ? { requirements } : {}),
        ...decisionCriteria(plan, prior),
        missingDecisionInput: needsConfirmation
          ? ('budget' as const)
          : plan.missingDecisionInput === 'budget' && budget
            ? plan.priority || previous?.priority
              ? ('candidates' as const)
              : ('priority' as const)
            : plan.missingDecisionInput,
      };
      const state: ShoppingState = {
        ...(previous && prior
          ? prior
          : { version: 1 as const, targets: [], journey: prior?.journey }),
        budget,
        coaching,
      };
      return {
        reply: {
          events: [],
          text: decisionGuidance(
            { ...plan, ...coaching },
            coaching.missingDecisionInput
          ),
        },
        state,
        checkpoint: await store.write(state),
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
    const reply = await tryFastCatalogChat({
      continuingBudget: plan.clearBudget
        ? null
        : plan.continuesDecision
          ? (prior?.budget ?? undefined)
          : undefined,
      tenant,
      messages,
      signal,
      cartCardsEnabled: false,
    });
    if (!reply || reply.unavailable) return null;
    const state = discoveryChoices(
      reply,
      prior && plan.clearBudget ? { ...prior, budget: null } : prior,
      plan.continuesDecision,
      plan.clearRequirements
    );
    if (!state) return { reply };
    return { reply, state, checkpoint: await store.write(state) };
  }
  if (
    focused === null &&
    plan.intent !== 'advice' &&
    !independentChoice(saved, previous, plan) &&
    (plan.intent === 'recheck' ||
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
