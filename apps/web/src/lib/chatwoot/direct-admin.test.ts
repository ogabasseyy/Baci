import { expect, it, vi } from 'vitest';
import { directAdmin } from './direct-admin';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./direct-inbox', () => ({ directInbox: rpc }));
vi.mock('./merchant-inbox-realtime', () => ({
  scheduleMerchantInboxRealtimeNotify: vi.fn(),
}));
it('rejects an unrelated response instead of returning another conversation', async () => {
  rpc.mockResolvedValueOnce({
    conversation: { id: 4000000000002 },
    messages: [],
  });
  expect((await directAdmin('merchant', 4000000000001, 'thread')).status).toBe(
    503
  );
});
it('reports ambiguous replies without recommending duplicate sends', async () => {
  rpc.mockResolvedValueOnce(null);
  const response = await directAdmin('merchant', 4000000000001, 'reply', {
    content: 'Hello',
  });
  expect((await response.json()).code).toBe('delivery_unknown');
});

it('does not acknowledge a customer message outside the page', async () => {
  const id = 4000000000001;
  rpc.mockResolvedValueOnce({
    conversation: { id },
    messages: [{ id: 7, sender: 'store' }],
  });
  expect(
    await (await directAdmin('merchant', id, 'thread')).json()
  ).not.toHaveProperty('ownershipToken');
});
it.each([
  '\u0000',
  '\ud800',
])('rejects unrepresentable staff text before signing', async (content) => {
  const calls = rpc.mock.calls.length;
  expect(
    (await directAdmin('merchant', 4000000000001, 'reply', { content })).status
  ).toBe(400);
  expect(rpc.mock.calls.length).toBe(calls);
});
