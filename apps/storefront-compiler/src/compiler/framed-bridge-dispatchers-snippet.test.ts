import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedBridgeDispatchersSnippet } from './framed-bridge-dispatchers-snippet';

describe('framed-bridge-dispatchers-snippet', () => {
  it('serializes navigation.go with navHooks, preserves conflict/indeterminate cart responses, and resists Map/Set prototype tampering', async () => {
    const calls: { method: string; args: unknown }[] = [];
    const stolenReceivers: unknown[] = [];
    const ctx: {
      nav?: (
        m: string,
        p: string,
        ep: number,
        hooks: unknown
      ) => Promise<unknown>;
      cart?: (m: string, a: unknown, ep: number) => Promise<unknown>;
      [key: string]: unknown;
    } = {
      hostPort: {},
      hostEpoch: 1,
      stolenReceivers,
      isValidHostRouteState: (v: Record<string, unknown>) =>
        Boolean(v && typeof v.epoch === 'number'),
      sendFramedBridgeRequest: async (method: string, args: unknown) => {
        calls.push({ method, args });
        if (method === 'navigation.go') {
          return {
            status: 'ok',
            value: {
              epoch: 3,
              routeId: 'search',
              params: {},
              canonicalPath: '/search',
              publicDataRevision: '1:1',
            },
          };
        }
        return { status: 'conflict', currentVersion: 4 };
      },
    };
    vm.runInNewContext(
      `
const hostPending = new Map();
const CART_MUTATION_METHODS = new Set(['cart.add', 'cart.reconcile']);
${buildFramedBridgeDispatchersSnippet()}
Object.defineProperty(Map.prototype, 'size', {
  configurable: true,
  get() {
    stolenReceivers.push(this);
    throw new Error('poisoned Map.prototype.size');
  },
});
Set.prototype.has = function () {
  stolenReceivers.push(this);
  return false;
};
globalThis.nav = dispatchFramedNavigation;
globalThis.cart = dispatchFramedCartOrCheckout;
`,
      ctx
    );
    if (typeof ctx.nav !== 'function' || typeof ctx.cart !== 'function') {
      throw new Error('Expected dispatcher functions');
    }

    const settled: unknown[] = [];
    const navRes = await ctx.nav('navigation.go', '/search', 1, {
      onSend: () => 'tok-1',
      onSettle: (tok: unknown, res: unknown) => settled.push({ tok, res }),
    });
    expect(navRes).toMatchObject({ status: 'ok' });
    expect(settled).toHaveLength(1);

    const cartRes = await ctx.cart(
      'cart.add',
      { variantId: 'v1', quantity: 1 },
      3
    );
    expect(cartRes).toEqual({ status: 'conflict', currentVersion: 4 });
    expect(calls).toHaveLength(2);
    expect(stolenReceivers).toHaveLength(0);
  });
});
