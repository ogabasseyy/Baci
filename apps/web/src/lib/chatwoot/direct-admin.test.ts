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
