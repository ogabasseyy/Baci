import 'server-only';
import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { isStorefrontShoppingAcknowledgement } from '@baci/shared/storefront';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { OGABASSEY_NEGOTIATION } from '@/app/api/chat/ogabassey-model-providers';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { fulfilShoppingPlan } from './fulfil-shopping-plan';
import { independentChoice } from './independent-choice';
import { merchantJourney } from './merchant-journey';
import { paymentPreference } from './payment-preference';
import { pendingContact } from './pending-contact';
import { prepareCoachingQuestion } from './prepare-coaching-question';
import { canInterpret } from './public-shopping-scope';
import { requestShoppingDecision } from './request-shopping-decision';
import { resolveFocusedPhone } from './resolve-focused-phone';
import { resumePendingBudget } from './resume-pending-budget';
import { santaLetterReply } from './santa-letter-reply';
import { serviceGuidance } from './service-guidance';
import { featureQuestion, missingFeature } from './shopping-advice';
import { shoppingCheckpoint } from './shopping-checkpoint';
import { shoppingProvider } from './shopping-provider';
import type { ShoppingReply } from './shopping-reply';
import { shoppingTurnContext } from './shopping-turn-context';
export type ServiceIntent = keyof typeof serviceGuidance;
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
  // Do not admit a reply to a private field as a shopping answer.
  if (saved && (!isolated || (prompt !== undefined && exchange.length === 2))) {
    const resumed = await resumePendingBudget({
      saved,
      last,
      tenant,
      signal,
      deadlineMs,
      store,
      onDecision: input.onDecision,
    });
    if (resumed !== undefined) return resumed;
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
      return prepareCoachingQuestion({
        plan,
        missing: plan.missingDecisionInput,
        prior,
        last,
        tenant,
        store,
      });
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
  return fulfilShoppingPlan({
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
  });
}
