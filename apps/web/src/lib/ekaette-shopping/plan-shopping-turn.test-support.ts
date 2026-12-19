import { vi } from 'vitest';
import { planShoppingTurn as planShoppingTurnImpl } from './plan-shopping-turn';
export const planShoppingTurn = planShoppingTurnImpl;

const mock = vi.hoisted(() => ({ generate: vi.fn(), providers: vi.fn() }));
vi.mock('@/ai/generate-object-with-chain', () => ({
  generateObjectWithChain: mock.generate,
}));
vi.mock('@/app/api/chat/ogabassey-model-providers', () => ({
  OGABASSEY_MODEL_PROVIDER_OPTIONS: {},
  getOgabasseyPreferredProviders: mock.providers,
}));

export { mock };
