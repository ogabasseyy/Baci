import {
  phoneOrdinal,
  resolvePhoneIntent,
} from '@/app/api/chat/ogabassey-phone-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';

export function planShoppingFallback(
  latest: string,
  prior: ShoppingState
): ShoppingPlan | null {
  if (!prior.targets.length) return null;
  // The validated state describes the latest selection. Older turns can name
  // phones or options that the shopper has since replaced.
  const models = prior.targets.map(({ model }) => model);
  const context =
    models.length === 2 ? `Compare ${models.join(' and ')}` : models[0];
  const intent = resolvePhoneIntent([
    { role: 'user', content: context },
    { role: 'user', content: latest },
  ]);
  if (!intent) return null;
  const { targets } = intent;
  const ordinal = targets.length === 1 ? phoneOrdinal(latest) : undefined;
  return {
    intent: !targets.length
      ? 'clarify'
      : targets.length === 2
        ? 'compare'
        : 'lookup',
    targets: targets.map((model, index) => {
      const position = ordinal ?? index;
      const reference =
        models[position] === model ? position : models.indexOf(model);
      return {
        model,
        storage: [],
        colors: [],
        conditions: [],
        ...(reference >= 0 ? { reference } : {}),
      };
    }),
    budget: prior.budget,
    priority: null,
  };
}
