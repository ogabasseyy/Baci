import { beforeEach, expect, vi } from 'vitest';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { orchestrateShoppingTurn } = await import('./orchestrate-shopping-turn');
const { mock, options, user, plan } = phoneShoppingFixture;
const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/lib/redis', () => ({
  getRedis: () => ({
    get: async (key: string) => cache.get(key),
    set: (key: string, value: unknown, opts: { ex: number; nx: boolean }) => {
      expect(opts).toMatchObject({ ex: 1800, nx: true });
      cache.set(key, value);
      return Promise.resolve('OK');
    },
  }),
}));
beforeEach(() => cache.clear());
const target = {
  ...plan.targets[0],
  model: 'iphone 15',
  colors: ['blue'],
  storage: [128],
};
const prior = { version: 1 as const, targets: [target], budget: null };
const request = (q: string) => ({ ...options(), messages: [user(q)], prior });
const recheck = {
  intent: 'recheck',
  readAnchor: 'saved',
  targets: [],
  budget: null,
  priority: 'stock',
  selectionIndex: 0,
};
export const shoppingTurnFixture = {
  cache,
  mock,
  options,
  user,
  plan,
  orchestrateShoppingTurn,
  prior,
  recheck,
  request,
  target,
};
