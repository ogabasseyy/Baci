import { expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => ({ rpc }) }));

import { directInbox } from './direct-inbox';

it('fails closed when persistence is unavailable', async () => {
  vi.stubEnv('EKAETTE_CHAT_EVENT_RPC_SECRET', 'x'.repeat(40));
  rpc.mockResolvedValue({ error: { code: 'failed' } });
  expect(await directInbox('merchant', { op: 'list' })).toBeNull();
  expect(rpc).toHaveBeenCalledOnce();
  vi.unstubAllEnvs();
});
