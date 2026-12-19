import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import type { ShoppingAction } from '@/schemas/ekaette-shopping-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { advanceCoaching } from './advance-coaching';
import { budgetClarification, decisionGuidance } from './decision-guidance';
import { pendingBudgetExclusive } from './read-shopping-amounts';
import type { shoppingCheckpoint } from './shopping-checkpoint';
import { decisionEvidence, shoppingBrief } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';
import { suspendCatalogueAction } from './suspend-shopping-lookup';

export async function prepareCoachingQuestion(input: {
  plan: ShoppingAction;
  missing: NonNullable<ShoppingAction['missingDecisionInput']>;
  prior?: ShoppingState;
  last: OgabasseyChatTurn;
  tenant: AgenticChatTenant;
  store: ReturnType<typeof shoppingCheckpoint>;
}) {
  const { plan, missing, prior, last, tenant, store } = input;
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
    missing,
    contextPrior,
    evidence
  );
  if (brief && question === 'budget' && state.coaching) {
    if (pendingBudgetExclusive(last.content))
      state.coaching.pendingExclusive = true;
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
