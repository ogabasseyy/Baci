import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-shopping-intent';
import { bindDiscovery } from './discovery-choices';
import { executePhoneShopping } from './execute-phone-shopping';
import { rememberCheckedChoice } from './remember-checked-choice';
import { resolveShoppingAction } from './resolve-shopping-action';
import { restoreUnavailableChoice } from './restore-unavailable-choice';
import { sameOptions } from './same-options';
import { suggestedPhoneTarget } from './suggested-phone-target';
import { unitHealthReply } from './unit-health-reply';

// Only planner-proposed preferences enter this boundary. Never turn a failed
// resolution into a second interpretation or a wider catalogue search.
export async function executeShoppingAction(
  input: Parameters<typeof executePhoneShopping>[0] & { prior?: ShoppingState },
  proposed: ShoppingPlan,
  admitted: boolean
) {
  const latest = input.messages.at(-1)?.content ?? '';
  const clarify = {
    reply: {
      events: [],
      text: 'Which phone and options should I check? Please confirm the model and any requirements you want me to keep.',
    },
    state: input.prior,
  };
  const { tenant } = input;
  const bound = bindDiscovery(proposed, input.prior);
  if (!bound) return clarify;
  const { prior, plan } = bound;
  const action = resolveShoppingAction(
    {
      ...plan,
      targets: plan.targets.map((item) => {
        if ('anchor' in item) return item;
        const { optionEvidence: _evidence, ...target } = item;
        const reference =
          prior?.targets.length === 1 &&
          prior.targets[0]?.model === target.model.toLowerCase() &&
          target.reference !== undefined
            ? 0
            : target.reference;
        return {
          ...target,
          reference,
          anchor: reference === undefined ? 'named' : 'saved',
        };
      }),
    },
    latest,
    tenant.currencyCode,
    prior
  );
  if (!action) return clarify;
  const intent = compileResolvedAction(action, prior, latest);
  if (!intent) return clarify;
  const guidance = action.unitHealth
    ? unitHealthReply(tenant.merchantSlug, action, intent.state, prior)
    : undefined;
  if (
    guidance &&
    (action.unitHealth === 'requirement' ||
      !['price', 'stock'].includes(action.plan.priority ?? ''))
  )
    return guidance;
  // Checks apply even when the planner repeats the suggested options and
  // bypasses the bare recheck optimization. Actual edits can search anew.
  const required = action.plan.targets.map(({ reference }, i) => {
    if (reference === undefined) return undefined;
    const source = plan.targets[i];
    const id = prior?.productIds?.[reference];
    if (input.prior?.displayed) return id;
    const suggested = suggestedPhoneTarget(prior, reference);
    const query = action.query[i];
    if (
      source &&
      'anchor' in source &&
      source.anchor === 'recommendation' &&
      suggested &&
      sameOptions(query.storage, suggested.storage) &&
      sameOptions(query.colors, suggested.colors) &&
      sameOptions(query.conditions, suggested.conditions)
    )
      return id;
    return undefined;
  });
  const result = await executePhoneShopping(
    input,
    {
      ...intent,
      productIdFor: (index: number) =>
        required[index] ?? intent.productIdFor(index),
    },
    admitted
  );
  if (guidance && result)
    result.reply = {
      ...result.reply,
      text: `${result.reply.text}\n\n${guidance.reply.text}`,
    };
  if (!result || result.reply.catalogChecked === false)
    return {
      reply: result?.reply ?? {
        events: [],
        catalogChecked: false,
        text: 'I couldn’t verify the current listings. Please try again.',
      },
      state: input.prior,
    };
  if (required.some((id, i) => id && id !== result.reply.targetProductIds?.[i]))
    return clarify;
  if (!result.state) return result;
  if (result.reply.unavailableConfiguration)
    return prior
      ? {
          ...result,
          state: restoreUnavailableChoice(
            prior,
            result.state,
            action.plan.targets[0]?.reference
          ),
        }
      : result;
  return {
    ...result,
    state: rememberCheckedChoice(prior, action, result.state),
  };
}
