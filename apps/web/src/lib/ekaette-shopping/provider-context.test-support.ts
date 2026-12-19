import { afterEach, vi } from 'vitest';
import { planShoppingTurn as planShoppingTurnImpl } from './plan-shopping-turn';
import { shoppingProvider as providersImpl } from './shopping-provider';
export const planShoppingTurn = planShoppingTurnImpl;
export const providers = providersImpl;

const run = vi.hoisted(() => vi.fn());
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: run,
}));
afterEach(() => vi.unstubAllEnvs());
function interpreted(input: Parameters<typeof planShoppingTurn>[0]) {
  return providers.run(() => {
    providers.setAdvice({
      action: 'recommend',
      priority: 'battery',
      subject: null,
    });
    return planShoppingTurn(input);
  });
}

export { interpreted, run };
