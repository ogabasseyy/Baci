import {
  actionSchema,
  type ShoppingAction,
} from '@/schemas/ekaette-shopping-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-resolved-action';
import { executePhoneShopping } from './execute-phone-shopping';
import { resolveAnchor } from './resolve-anchor';
import { suggestedPhoneTarget } from './suggested-phone-target';

// The planner selects an index. It cannot write preferences, supply an ID
// or quote a saved price. Conflicts require clarification before a read.
export async function recheckShoppingSelection(
  input: Parameters<typeof executePhoneShopping>[0] & {
    prior?: ShoppingState;
    plan: ShoppingAction;
    requiredProductId?: string;
  }
) {
  if (input.signal.aborted || Date.now() >= input.deadlineMs) return null;
  const { prior, tenant } = input;
  const plan = actionSchema.safeParse(input.plan).data;
  const clarify = {
    reply: {
      events: [],
      text: 'Which phone and options should I check for you?',
    },
    state: prior,
  };
  if (
    !prior ||
    !plan ||
    plan.intent !== 'recheck' ||
    !plan.readAnchor ||
    plan.targets.length ||
    plan.budget ||
    plan.clearBudget ||
    plan.needsBudget ||
    plan.unverifiedRequirements ||
    (prior.budget && prior.budget.currency !== tenant.currencyCode)
  )
    return clarify;
  const index = resolveAnchor(
    { anchor: plan.readAnchor, reference: plan.selectionIndex },
    prior
  );
  if (index == null) return clarify;
  const saved = prior.targets[index];
  const pick = prior.suggestion;
  const suggested =
    plan.readAnchor === 'recommendation'
      ? suggestedPhoneTarget(prior, index)
      : undefined;
  const target = plan.readAnchor === 'recommendation' ? suggested : saved;
  if (
    !target ||
    target.unverifiedRequirements ||
    (target.budget && target.budget.currency !== tenant.currencyCode)
  )
    return clarify;
  const intent = compileResolvedAction(
    {
      plan: {
        intent: 'lookup',
        targets: [{ ...target, reference: index }],
        priority: plan.priority === 'stock' ? 'stock' : 'price',
        budget: prior.budget,
      },
      query: [target],
      saved: [saved],
    },
    prior,
    input.messages.at(-1)?.content ?? ''
  );
  if (!intent) return clarify;
  // A recommendation narrows the existing target. Compilation normally drops
  // listing identity on changed options, but these options came from that
  // listing, and the checks above prevent overriding shopper constraints.
  const listing =
    input.requiredProductId ??
    (suggested && pick ? prior.productIds?.[pick.index] : undefined);
  const checked = await executePhoneShopping(
    input,
    listing ? { ...intent, productIdFor: () => listing } : intent
  );
  // The catalogue may fall back to a model search if the original listing
  // disappeared. Never quote a different product as the saved recommendation.
  if (checked?.reply.catalogChecked === false)
    return { reply: checked.reply, state: prior };
  if (checked && listing && checked.reply.targetProductIds?.[0] !== listing)
    return {
      reply: {
        events: [],
        text: 'I couldn’t verify the original listing. Would you like me to check other offers for the same configuration?',
      },
      state: prior,
    };
  if (checked && suggested && pick)
    return {
      reply: checked.reply,
      state: { ...prior, focusedIndex: pick.index },
    };
  if (!checked) return checked;
  if (prior.targets.length === 1) {
    const listingId = prior.productIds?.[index];
    if (
      !pick ||
      !suggestedPhoneTarget(prior, index) ||
      !listingId ||
      checked.reply.targetProductIds?.[0] !== listingId
    )
      return checked;
  }
  // A read changes focus, not the order or option constraints of the comparison.
  // The response only describes the requested item. Never cache its quoted facts.
  return { reply: checked.reply, state: { ...prior, focusedIndex: index } };
}
