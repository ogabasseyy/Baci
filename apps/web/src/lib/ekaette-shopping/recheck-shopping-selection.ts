import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
import { conflictsWithSelection } from './conflicts-with-selection';
import { executePhoneShopping } from './execute-phone-shopping';
import { readShoppingAmounts } from './read-shopping-amounts';

// The planner selects an index. It cannot write preferences, supply an ID
// or quote a saved price. Conflicts require clarification before a read.
export async function recheckShoppingSelection(
  input: Parameters<typeof executePhoneShopping>[0] & {
    prior?: ShoppingState;
    plan: ShoppingPlan;
  }
) {
  if (input.signal.aborted || Date.now() >= input.deadlineMs) return null;
  const { plan, prior, tenant } = input;
  const index =
    plan.selectionIndex ?? (prior?.targets.length === 1 ? 0 : undefined);
  const saved = index === undefined ? undefined : prior?.targets[index];
  const pick = prior?.suggestion;
  // Never override a verified Options selection or a hard requirement.
  const suggested =
    saved &&
    pick &&
    pick.index === index &&
    !prior?.selectedSkus?.[pick.index] &&
    (!saved.storage.length || saved.storage.includes(pick.gb)) &&
    (!saved.conditions.length ||
      (pick.condition && saved.conditions.includes(pick.condition)));
  const target = suggested
    ? {
        ...saved,
        storage: [pick.gb],
        conditions: pick.condition ? [pick.condition] : saved.conditions,
      }
    : saved;
  const clarify = {
    reply: {
      events: [],
      text: 'Which phone and options should I check for you?',
    },
    state: prior,
  };
  if (
    !target ||
    !prior ||
    plan.targets.length ||
    plan.budget ||
    plan.unverifiedRequirements
  )
    return clarify;
  const latest = input.messages.at(-1)?.content ?? '';
  if (readShoppingAmounts(latest, tenant.currencyCode).size) {
    return {
      reply: {
        events: [],
        text: 'Is that amount your maximum budget, or a price you’d like me to check?',
      },
      state: prior,
    };
  }
  if (conflictsWithSelection(latest, tenant.currencyCode, target))
    return clarify;
  const intent = compileShoppingIntent(
    {
      intent: 'lookup',
      targets: [{ ...target, reference: index }],
      priority: plan.priority === 'stock' ? 'stock' : 'price',
      budget: prior.budget,
    },
    tenant.currencyCode,
    prior
  );
  if (!intent) return clarify;
  // A recommendation narrows the existing target. Compilation normally drops
  // listing identity on changed options, but these options came from that
  // listing, and the checks above prevent overriding shopper constraints.
  const listing = suggested ? prior.productIds?.[pick.index] : undefined;
  const checked = await executePhoneShopping(
    input,
    listing ? { ...intent, productIdFor: () => listing } : intent
  );
  // The catalogue may fall back to a model search if the original listing
  // disappeared. Never quote a different product as the saved recommendation.
  if (checked && listing && checked.reply.targetProductIds?.[0] !== listing)
    return {
      reply: {
        events: [],
        text: 'I couldn’t verify the original listing. Would you like me to check other offers for the same configuration?',
      },
      state: prior,
    };
  if (checked && suggested)
    return {
      reply: checked.reply,
      state: { ...prior, focusedIndex: pick.index },
    };
  if (!checked || prior.targets.length !== 2 || index === undefined)
    return checked;
  // A read changes focus, not the order or option constraints of the comparison.
  // The response only describes the requested item. Never cache its quoted facts.
  return { reply: checked.reply, state: { ...prior, focusedIndex: index } };
}
