import 'server-only';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { analyzeFastCatalogBudget } from '@/app/api/chat/fast-catalog-budget';
import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { getOgabasseyShoppingHistory } from '@/app/api/chat/get-ogabassey-shopping-history';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { resolveConversationBudgetLimit } from '@/app/api/chat/ogabassey-catalog-agent-budget';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { OGABASSEY_NEGOTIATION } from '@/app/api/chat/ogabassey-model-providers';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { readPhoneOrdinals } from '@/app/api/chat/read-phone-ordinals';
import { requestsPhoneListingFacts } from '@/app/api/chat/requests-phone-listing-facts';
import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
import { executePhoneShopping } from './execute-phone-shopping';
import { explicitPhoneRefinement } from './explicit-phone-refinement';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';
import { hasPhoneShoppingFollowUp } from './has-phone-shopping-follow-up';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';
import { phoneShoppingSpecTopics } from './phone-shopping-spec-topics';
import { planShoppingExplanation } from './plan-shopping-explanation';
import { planShoppingFallback } from './plan-shopping-fallback';
import { preserveShoppingBudgets } from './preserve-shopping-budgets';
import { readShoppingAmounts } from './read-shopping-amounts';
import { readUsedIphoneBatteryGuidance } from './read-used-iphone-battery-guidance';
import { rechecksCurrentPhoneChoice } from './rechecks-current-phone-choice';
import { requestShoppingDecision } from './request-shopping-decision';
import { stripShoppingBudgetRemoval } from './strip-shopping-budget-removal';

export async function runPhoneShoppingTurn(input: {
  messages: OgabasseyChatTurn[];
  tenant: AgenticChatTenant;
  deadlineMs: number;
  signal: AbortSignal;
  prior?: ShoppingState;
  legacyFallback?: boolean;
  decision?: Awaited<ReturnType<typeof requestShoppingDecision>>;
}) {
  const { tenant, signal } = input;
  const messages = getOgabasseyShoppingHistory(input.messages);
  const prior =
    messages.length === input.messages.length ? input.prior : undefined;
  const latest = messages.at(-1);
  if (
    latest?.role !== 'user' ||
    signal.aborted ||
    OGABASSEY_NEGOTIATION.test(latest.content) ||
    resolveOgabasseyCommerceContext(messages).guarded
  )
    return null;
  const latestModels = matchOgabasseyPhoneModels(latest.content);
  // The generic subject detector only has the current sentence. A planner
  // reference to the one active phone already identifies the subject.
  const refinement =
    input.decision?.plan === null &&
    prior?.targets.length === 1 &&
    !latestModels.length
      ? explicitPhoneRefinement(latest.content, prior.targets[0].model)
      : undefined;
  const normalizeReference = (
    proposed: NonNullable<typeof input.decision>['plan']
  ) => {
    const choice = proposed?.targets[0];
    // Rebase stale references only for a single unambiguous model.
    const ordinals = readPhoneOrdinals(latest.content);
    // The transcript may still contain a discarded comparison. Keep the
    // sole explicit state reference when the planner also emitted a stale peer.
    if (
      proposed?.intent === 'recommend' &&
      proposed.buyingGoal &&
      proposed.targets.length === 2 &&
      prior?.targets.length === 1 &&
      !latestModels.length &&
      !ordinals.first &&
      !ordinals.second
    ) {
      const active = proposed.targets.filter(
        (t) =>
          t.reference === 0 && t.model.toLowerCase() === prior.targets[0].model
      );
      const stale = proposed.targets.find(
        (t) =>
          t.reference === undefined &&
          t.model.toLowerCase() !== prior.targets[0].model
      );
      if (
        active.length === 1 &&
        stale &&
        !stale.budget &&
        !stale.unverifiedRequirements
      )
        return { ...proposed, targets: active };
    }
    return proposed?.targets.length === 1 &&
      prior?.targets.length === 1 &&
      choice?.reference === 1 &&
      choice.model.toLowerCase() === prior.targets[0].model &&
      !latestModels.length &&
      !ordinals.first &&
      !ordinals.second
      ? { ...proposed, targets: [{ ...choice, reference: 0 }] }
      : proposed;
  };
  const decision =
    normalizeReference(input.decision?.plan ?? null) ?? refinement;
  const target = decision?.targets[0];
  const resolvedReference =
    decision?.intent === 'lookup' &&
    decision.targets.length === 1 &&
    prior?.targets.length === 1 &&
    target?.reference === 0 &&
    target.model.toLowerCase() === prior.targets[0].model &&
    Boolean(
      target.storage.length || target.conditions.length || target.colors.length
    );
  // The planner can resolve a technical question whose wording alone is
  // ambiguous. Keep the hard scope checks and require grounded targets below.
  const technicalDiscussion = Boolean(
    decision?.technicalDiscussion &&
      (decision.intent === 'lookup' || decision.intent === 'compare') &&
      decision.priority &&
      decision.priority in phoneShoppingSpecTopics &&
      decision.targets.length &&
      (latestModels.length ||
        decision.targets.every(
          (t) =>
            t.reference !== undefined &&
            prior?.targets[t.reference]?.model === t.model.toLowerCase()
        ))
  );
  if (
    shouldDeferPhoneIntent(
      latest.content,
      latestModels.length > 0,
      resolvedReference,
      technicalDiscussion
    )
  )
    return null;
  const withoutBudgetRemoval = stripShoppingBudgetRemoval(latest.content);
  const localBudget = analyzeFastCatalogBudget(
    withoutBudgetRemoval,
    tenant.currencyCode
  );
  if (
    localBudget.invalid ||
    localBudget.ambiguousCurrency ||
    localBudget.unsupportedCurrency
  )
    return null;
  const budgetChange = localBudget.price
    ? { ...localBudget.price, currency: tenant.currencyCode }
    : withoutBudgetRemoval !== latest.content
      ? null
      : undefined;
  const battery = readUsedIphoneBatteryGuidance(
    tenant.merchantSlug,
    latest.content,
    prior,
    latestModels,
    budgetChange
  );
  if (
    battery &&
    (battery.intent === 'question' || battery.state) &&
    !requestsPhoneListingFacts(withoutBudgetRemoval)
  )
    return {
      reply: { events: [], text: battery.text },
      state: battery.state,
    };
  const hasContext =
    prior?.targets.length ||
    messages.some(
      ({ role, content }) =>
        role === 'user' && matchOgabasseyPhoneModels(content).length > 0
    );
  if (!hasContext && !input.legacyFallback) return null;
  const previousQuestion = messages
    .slice(0, -1)
    .findLast(
      ({ role, content }) => role === 'user' && !isPhoneShoppingRetry(content)
    )?.content;
  const explanationPlan =
    !decision && prior && budgetChange === undefined
      ? planShoppingExplanation(latest.content, previousQuestion, prior)
      : null;
  if (
    !decision &&
    hasContext &&
    !latestModels.length &&
    !localBudget.price &&
    withoutBudgetRemoval === latest.content &&
    !explanationPlan &&
    !hasPhoneShoppingFollowUp(latest.content)
  )
    return null;
  const lookupPlan =
    prior &&
    budgetChange === undefined &&
    !latestModels.length &&
    rechecksCurrentPhoneChoice(latest.content)
      ? planShoppingFallback(latest.content, prior, previousQuestion)
      : null;
  const selectedPlan = refinement ?? explanationPlan ?? lookupPlan;
  const { admitted: paidBudget, plan: proposed } =
    input.decision ??
    (hasContext && !selectedPlan
      ? await requestShoppingDecision({ ...input, messages, prior })
      : { admitted: false, plan: null });
  if (signal.aborted) return null;
  const providerPlan = normalizeReference(proposed);
  const plan =
    (lookupPlan?.intent === 'clarify' ? lookupPlan : providerPlan) ??
    selectedPlan ??
    (prior && !latestModels.length
      ? planShoppingFallback(latest.content, prior, previousQuestion)
      : null);
  const historyIntent =
    plan && !prior ? (resolvePhoneIntent(messages) ?? undefined) : undefined;
  const transcriptBudget =
    localBudget.referencesPriorBudget ||
    (!prior && historyIntent?.inheritedRequests.length)
      ? resolveConversationBudgetLimit(messages, tenant.currencyCode, 'phone')
      : undefined;
  // Only a single target can promote its per-device ceiling.
  const proposedBudget =
    plan?.targets.length === 1
      ? (plan.targets[0].budget ?? plan.budget)
      : plan?.targets.length === 2 && !plan.targets.some((item) => item.budget)
        ? plan.budget
        : null;
  const amounts =
    proposedBudget && !localBudget.price
      ? readShoppingAmounts(latest.content, tenant.currencyCode)
      : undefined;
  const verifiedAmount =
    proposedBudget?.currency === tenant.currencyCode &&
    amounts?.size === 1 &&
    amounts.has(proposedBudget.amount)
      ? proposedBudget
      : undefined;
  const validatedPlan =
    plan &&
    preserveShoppingBudgets(
      plan,
      latest.content,
      tenant.currencyCode,
      localBudget.price ?? verifiedAmount,
      prior,
      transcriptBudget
    );
  const grounded =
    validatedPlan &&
    groundPhoneShoppingPlan({
      latest: latest.content,
      plan: validatedPlan,
      semanticPlan:
        plan === providerPlan &&
        (plan.intent === 'recommend' ||
          plan.technicalDiscussion === true ||
          !!plan.researchFocus),
      prior,
      historyIntent,
    });
  if (plan && !validatedPlan) return null;
  if (technicalDiscussion && !grounded) return null;
  if (!grounded && plan?.intent === 'recommend' && proposedBudget) {
    const text =
      'I couldn’t verify those choices within your budget. Can you confirm the full model names?';
    return { reply: { events: [], text }, state: prior };
  }
  const plannedIntent = grounded
    ? compileShoppingIntent(
        grounded,
        tenant.currencyCode,
        prior,
        latest.content,
        historyIntent?.inheritedRequests,
        transcriptBudget
      )
    : null;
  if (grounded && !plannedIntent) return null;
  if (
    !plannedIntent &&
    !latestModels.length &&
    prior?.targets.some((target) => target.unverifiedRequirements)
  ) {
    return {
      reply: {
        events: [],
        text: 'I couldn’t verify the requirements for that phone. Which model and options should I check?',
      },
      state: prior,
    };
  }
  if (!plannedIntent && !input.legacyFallback && paidBudget) return null;
  if (
    !paidBudget &&
    !explanationPlan &&
    getOgabasseyPhoneSpecTopic(latest.content) &&
    !requestsPhoneListingFacts(latest.content) &&
    !prior?.budget &&
    !resolveConversationBudgetLimit(messages, tenant.currencyCode, 'phone')
  )
    return null;
  const result = await executePhoneShopping(
    { ...input, messages },
    plannedIntent,
    paidBudget,
    !!explanationPlan
  );
  if (battery && result) result.reply.text += `\n\n${battery.text}`;
  return result;
}
