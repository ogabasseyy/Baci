import { expect, it, vi } from 'vitest';
import { LegacyBridgeError } from '@/lib/cart/legacy-canonical-bridge';
import { handleCanonicalUcpCart } from './ucp-canonical-cart';

vi.mock('server-only', () => ({}));

const input = {
  merchant: { id: 'merchant', slug: 'shop' },
  cartId: 'legacy',
  agentId: 'agent',
  action: 'read' as const,
};

function fixture() {
  const state = {
    cartId: 'canonical',
    merchantId: 'merchant',
    state: 'active',
    version: 3,
    currency: 'USD',
    expiresAt: '2099-01-01',
    checkoutSessionId: null,
    replayed: false,
    lines: [],
  };
  const open = vi.fn().mockResolvedValue({ state });
  const operate = vi.fn().mockResolvedValue({
    ok: true,
    state,
    continueUrl: 'https://shop/cart#handoff=secret',
    proof: 'never-expose-proof',
  });
  return {
    readOperationId: vi
      .fn()
      .mockReturnValueOnce('read-one')
      .mockReturnValue('read-two'),
    enabled: vi.fn().mockResolvedValue(true),
    open,
    operate,
  };
}

it('does not mint a handoff credential for a plain read', async () => {
  const deps = fixture();
  await handleCanonicalUcpCart(input, deps as never);
  expect(deps.operate).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ handoff: false })
  );
  await handleCanonicalUcpCart({ ...input, action: 'update' }, deps as never);
  expect(deps.operate).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ handoff: true })
  );
});

it('keeps signed mutation operation keys stable and refreshes read handoff attempt identity', async () => {
  const deps = fixture();
  await handleCanonicalUcpCart(
    { ...input, action: 'cancel', operationId: 'same', expectedVersion: 3 },
    deps as never
  );
  const first = deps.operate.mock.calls[0][1].operationId;
  await handleCanonicalUcpCart(
    { ...input, action: 'cancel', operationId: 'same', expectedVersion: 3 },
    deps as never
  );
  expect(deps.operate.mock.calls[1][1].operationId).toBe(first);
  await handleCanonicalUcpCart(input, deps as never);
  await handleCanonicalUcpCart(input, deps as never);
  expect(deps.operate.mock.calls[2][1].operationId).not.toBe(
    deps.operate.mock.calls[3][1].operationId
  );
});

it('retains the owner recovery handle in cart_id for the next read', async () => {
  const deps = fixture();
  const first = await handleCanonicalUcpCart(input, deps as never);
  await handleCanonicalUcpCart(
    { ...input, cartId: String(first?.body.cart_id) },
    deps as never
  );
  expect(deps.open).toHaveBeenLastCalledWith(
    expect.objectContaining({ handle: 'legacy' })
  );
});

it('derives replay-safe mutation keys when the request omits an operation id', async () => {
  const deps = fixture();
  await handleCanonicalUcpCart(
    { ...input, action: 'cancel', expectedVersion: 3 },
    deps as never
  );
  await handleCanonicalUcpCart(
    { ...input, action: 'cancel', expectedVersion: 3 },
    deps as never
  );
  expect(deps.operate.mock.calls[0][1].operationId).toBe(
    deps.operate.mock.calls[1][1].operationId
  );
});

it('returns expired canonical ownership as not found without leaking authority details', async () => {
  const deps = fixture();
  deps.open.mockRejectedValue(new LegacyBridgeError('expired'));
  expect(await handleCanonicalUcpCart(input, deps as never)).toEqual({
    status: 404,
    body: { error: 'Cart not found' },
  });
});

it('propagates edgeStorefrontEnabled to the legacy bridge when UCP merchant is edge-enrolled', async () => {
  const deps = fixture();
  deps.enabled.mockResolvedValue({
    enabled: true,
    edgeStorefrontEnabled: true,
  });
  await handleCanonicalUcpCart(
    {
      ...input,
      merchant: {
        id: 'merchant',
        slug: 'shop',
        custom_domain: 'edge.example.com',
      },
      action: 'checkout',
      operationId: 'edge-checkout',
    },
    deps as never
  );
  expect(deps.open).toHaveBeenCalledWith(
    expect.objectContaining({
      merchant: {
        id: 'merchant',
        slug: 'shop',
        customDomain: 'edge.example.com',
        edgeStorefrontEnabled: true,
      },
    })
  );
});
