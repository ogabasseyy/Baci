import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  getCart: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/chatwoot/apply-santa-price-to-cart', () => ({
  applySantaPriceToCart: mocks.apply,
}));
vi.mock('@/lib/cart/cart-runtime-env', () => ({
  getCartProofEnvironment: () => 'test',
}));
vi.mock('@/lib/cart/chatwoot-proof-expiry', () => ({
  resolveChatwootCartProofExpiry: () => null,
}));
vi.mock('@/lib/cart/grant-operations', () => ({
  loadLiveGrantOperations: async () => ({ allowedOperations: ['add'] }),
  upgradeLegacySessionPrincipal: async (_client: unknown, value: unknown) =>
    value,
}));
vi.mock('@/lib/cart/response', () => ({ setCartSessionCookie: vi.fn() }));
vi.mock('@/lib/cart/scoped-client', () => ({
  createCartScopedClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/lib/cart/service', () => ({ getCart: mocks.getCart }));
vi.mock('@/lib/cart/session-proof', () => ({
  cartSessionCookieMaxAge: () => 0,
  issueCartSessionProof: () => 'proof',
}));
vi.mock('@/lib/chatwoot/commerce-context', () => ({
  hashCartSessionProof: () => 'c'.repeat(64),
  renewChatwootSessionCapability: vi.fn(),
}));

import { commitChatwootCartAdd } from './commit-cart-add';
import { cart, input, principal } from './commit-cart-add.test-support';

const santaOffer = { productId: 'p-1', grantedPrice: 98000 };
const onSantaPriceNotApplied = vi.fn();
const add = async (offer: typeof santaOffer | null = santaOffer) =>
  (
    await commitChatwootCartAdd({
      ...input,
      santaOffer: offer,
      onSantaPriceNotApplied,
    })
  ).json();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: { ok: true } });
  mocks.getCart.mockResolvedValue({ ok: true, cart: cart(14) });
  mocks.apply.mockResolvedValue('applied');
});

describe('commitChatwootCartAdd with a Santa price', () => {
  it('saves the price before it reads and reports the cart', async () => {
    const order: string[] = [];
    mocks.apply.mockImplementation(async () => {
      order.push('price');
      return 'applied';
    });
    mocks.getCart.mockImplementation(async () => {
      order.push('read');
      return { ok: true, cart: cart(14) };
    });

    expect(await add()).toMatchObject({ accepted: true, cartVersion: 14 });
    expect(order).toEqual(['price', 'read']);
    expect(mocks.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        principal,
        offer: santaOffer,
        addOperationId: 'add-request-01',
      })
    );
    expect(onSantaPriceNotApplied).not.toHaveBeenCalled();
  });

  it('reports a price it could not apply', async () => {
    mocks.apply.mockResolvedValue('not_applied');

    expect(await add()).toMatchObject({ accepted: true });
    expect(onSantaPriceNotApplied).toHaveBeenCalledOnce();
  });

  it('stays quiet when a retried add was already priced', async () => {
    mocks.apply.mockResolvedValue('already_priced');

    await add();

    expect(onSantaPriceNotApplied).not.toHaveBeenCalled();
  });

  it('prices nothing without an offer', async () => {
    await add(null);

    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('prices nothing when the add itself is refused', async () => {
    mocks.rpc.mockResolvedValue({ data: { ok: false, code: 'invalid_item' } });

    expect(await add()).toEqual({ accepted: false, code: 'not_addable' });
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(onSantaPriceNotApplied).not.toHaveBeenCalled();
  });
});
