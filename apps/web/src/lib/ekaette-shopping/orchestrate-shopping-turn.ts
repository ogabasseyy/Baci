import 'server-only';
import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { isStorefrontShoppingAcknowledgement } from '@baci/shared/storefront';
import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { tryFastCatalogChat } from '@/app/api/chat/fast-catalog-flow';
import type { FastCatalogReply } from '@/app/api/chat/fast-catalog-reply';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { OGABASSEY_NEGOTIATION } from '@/app/api/chat/ogabassey-model-providers';
import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { santaLetterPlan } from '@/schemas/santa-letter-plan';
import { hasPhoneShoppingFollowUp } from './has-phone-shopping-follow-up';
import { merchantJourney } from './merchant-journey';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import { requestShoppingDecision } from './request-shopping-decision';
import { resolveFocusedPhone } from './resolve-focused-phone';
import { restoreUnavailableChoice } from './restore-unavailable-choice';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';
import { santaLetterReply } from './santa-letter-reply';
import { shoppingCheckpoint } from './shopping-checkpoint';

const INSPECTION = {
  activation:
    'Have the seller remove the previous owner’s account and let you complete setup. Walk away if the phone still asks for their password.',
  battery:
    'Check battery health on the actual phone and watch for sudden drops in charge.',
  repairs:
    'Ask what has been replaced and check for parts or service warnings in Settings.',
  network: 'Try your own SIM and make a call before committing.',
  hardware:
    'Test the cameras, microphone, charging port and touch response across the screen.',
};
// These navigational replies never collect personal details. Only the
// checkout channel may ask for them and mark the exact collection step.
const serviceGuidance = {
  orders:
    'Open your account orders to check payment or delivery status, or select an order and confirm a cancellation.',
  checkout_help:
    'You need at least one item in your cart to check out. Choose your options, add the item, then open your cart and select Checkout. You can review delivery and the total before paying.',
  checkout:
    'Open your cart and select Checkout. If your cart is empty, add an item first. Review your delivery address and total before paying.',
  delivery:
    'Delivery options and fees depend on your destination. You can review both at checkout before paying.',
  payment_help:
    'For a new purchase, choose a payment method at checkout in your cart. For a payment you already made, check the order in your account. Please keep payment details out of chat.',
  handoff:
    'You can reach the Ogabassey team here: https://ogabassey.com/contact',
};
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
  if (previous && classifyOgabasseyChatTurn(previous).collectsContact)
    return null;
  const messages = getOgabasseyShoppingHistory(input.messages);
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
  const isolated = messages.length !== input.messages.length;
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
  const { admitted, plan } = await requestShoppingDecision({
    santaPhase: santaPhase === 'off' ? undefined : santaPhase,
    tenant,
    signal,
    deadlineMs,
    // Preserve the shopping discussion alongside the saved choices. After a
    // privacy boundary, skip any trailing acknowledgement of the private turn.
    messages: isolated
      ? messages.slice(messages.findIndex((turn) => turn.role === 'user'))
      : messages,
    prior,
  });
  if (signal.aborted) return null;
  if (plan) {
    input.onDecision?.(plan.intent);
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
    if (Object.hasOwn(serviceGuidance, plan.intent)) {
      const service = plan.intent as ServiceIntent;
      if (service === 'payment_help' && plan.journey) {
        const { situation, creditDeclined, reopensCredit } = plan.journey;
        const journey = {
          situation,
          creditDeclined:
            situation === 'no_credit' ||
            creditDeclined ||
            (prior?.journey?.creditDeclined === true && !reopensCredit),
        };
        const state: ShoppingState = {
          version: 1,
          targets: [],
          budget: null,
          ...prior,
          journey,
        };
        const [text, checkpoint] = await Promise.all([
          merchantJourney(tenant, journey, signal),
          store.write(state),
        ]);
        return { service, state, checkpoint, reply: { text, events: [] } };
      }
      return {
        service,
        reply: {
          events: [],
          text: serviceGuidance[service],
        },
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
  if (plan?.intent === 'discover') {
    const reply = await tryFastCatalogChat({
      tenant,
      messages,
      signal,
      cartCardsEnabled: false,
    });
    if (!reply || reply.unavailable) return null;
    if (!prior?.journey) return { reply };
    const state: ShoppingState = {
      version: 1,
      targets: [],
      budget: null,
      journey: prior.journey,
    };
    return { reply, state, checkpoint: await store.write(state) };
  }
  // A failed SKU lookup affects references to that choice only. Let the
  // planner route a new search, advice or service turn independently.
  const independentChoice = () => {
    const ids = saved?.productIds;
    if (
      saved?.targets.length !== 2 ||
      ids?.length !== 2 ||
      ids[0] === ids[1] ||
      !previous
    )
      return false;
    const failedId = readOgabasseyChatCardContext(previous.content)?.focus?.id;
    const unaffected =
      failedId === ids[0] ? 1 : failedId === ids[1] ? 0 : undefined;
    if (unaffected === undefined) return false;
    if (plan?.intent === 'recheck') return plan.selectionIndex === unaffected;
    return (
      plan?.intent === 'lookup' &&
      plan.targets.length === 1 &&
      plan.targets[0].reference === unaffected &&
      plan.targets[0].model.toLowerCase() === saved.targets[unaffected].model
    );
  };
  if (
    focused === null &&
    plan?.intent !== 'advice' &&
    !independentChoice() &&
    (plan?.intent === 'recheck' ||
      plan?.targets.some((target) => target.reference !== undefined) ||
      (!matchOgabasseyPhoneModels(last.content).length &&
        (plan?.targets.length ||
          (!plan && hasPhoneShoppingFollowUp(last.content)))))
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
  if (plan?.intent === 'advice') {
    if (!plan.checks?.length) return null;
    const tips = [...new Set(plan.checks)].map((key) => INSPECTION[key]);
    result = { reply: { events: [], text: tips.join('\n\n') }, state: prior };
  } else if (plan?.intent === 'recheck') {
    result = await recheckShoppingSelection({
      tenant,
      signal,
      deadlineMs,
      messages,
      prior,
      plan,
    });
  } else {
    result = await runPhoneShoppingTurn({
      tenant,
      messages,
      deadlineMs,
      signal,
      prior,
      legacyFallback: true,
      decision: { plan, admitted },
    });
  }
  if (signal.aborted) return null;
  if (!result) return null;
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
  if (prior && result.reply.unavailableConfiguration) {
    result.state = restoreUnavailableChoice(
      prior,
      next,
      plan?.targets[0]?.reference
    );
  }
  const priority =
    plan?.targets.length === result.state.targets.length && plan.priority
      ? plan.priority
      : sameSelection
        ? prior?.priority
        : undefined;
  if (priority) result.state = { ...result.state, priority };
  const checkpoint = await store.write(result.state);
  return checkpoint ? { ...result, checkpoint } : result;
}
