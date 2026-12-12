import type { CartSnapshot } from '@baci/shared/cart';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadChatwootLineLabels } from './cart-variant-labels';

const { rpc, filter } = vi.hoisted(() => ({ rpc: vi.fn(), filter: vi.fn() }));
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => ({ rpc }) }));
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockReturnValue({
    select: () => ({ abortSignal: () => ({ in: filter }) }),
  });
});
function cart(count = 1): CartSnapshot {
  return {
    cartId: 'cart',
    merchantId: 'shop',
    state: 'active',
    version: 1,
    currency: 'NGN',
    estimatedTotals: false,
    subtotalMinor: count,
    totalMinor: count,
    expiresAt: '2026-12-31T00:00:00Z',
    lines: Array.from({ length: count }, (_, i) => ({
      id: `line-${i}`,
      item: { productId: 'p', variantId: 'v' },
      quantity: 1,
      unitPriceMinor: 1,
      lineTotalMinor: 1,
    })),
  };
}
const row = {
  id: 'v',
  product_id: 'p',
  attributes: {
    storage: '128 GB',
    color: 'Blue',
    ram: '8GB',
    notes: 'private',
  },
};
it('does not fetch variants for an empty, plain or oversized cart', async () => {
  const plain = cart();
  delete plain.lines[0].item.variantId;
  for (const input of [plain, cart(0), cart(21)])
    expect(await loadChatwootLineLabels(input)).toEqual({});
  expect(rpc).not.toHaveBeenCalled();
});
it('keeps twenty lines distinct with one batch and skips malformed rows', async () => {
  filter.mockResolvedValue({
    data: [null, { ...row, id: 'different' }, row],
    error: null,
  });
  const result = await loadChatwootLineLabels(cart(20));
  expect(Object.keys(result)).toHaveLength(20);
  expect(result['line-19']).toBe('128GB / 8GB RAM / Blue');
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(filter).toHaveBeenCalledWith('id', ['v']);
});
it.each([
  null,
  [],
  { color: 22 },
  { color: 'blue', colour: 'red' },
  { color: 'b'.repeat(60), size: 'M'.repeat(30) },
  { sku: 'secret', notes: 'internal' },
])('omits malformed, oversized or private attributes %j', async (attributes) => {
  filter.mockResolvedValue({ data: [{ ...row, attributes }], error: null });
  expect(await loadChatwootLineLabels(cart())).toEqual({});
});
it.each([
  { error: { message: 'unavailable' }, data: [row] },
  { data: null },
  { data: row },
  { data: [{ ...row, product_id: 'another' }] },
])('degrades safely on unavailable or mismatched data', async (response) => {
  filter.mockResolvedValue(response);
  expect(await loadChatwootLineLabels(cart())).toEqual({});
});

it('returns promptly and cancels a stalled variant lookup even when the transport ignores abort', async () => {
  vi.useFakeTimers();
  try {
    const abortSignal = vi.fn((_signal: AbortSignal) => ({ in: filter }));
    rpc.mockReturnValue({ select: () => ({ abortSignal }) });
    filter.mockReturnValueOnce(new Promise(() => {}));
    const completed = vi.fn();
    void loadChatwootLineLabels(cart()).then(completed);
    await vi.advanceTimersByTimeAsync(1000);
    expect(completed).toHaveBeenCalledWith({});
    expect(abortSignal.mock.calls[0][0].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
