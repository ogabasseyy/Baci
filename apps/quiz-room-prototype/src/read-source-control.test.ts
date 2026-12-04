import { expect, it, vi } from 'vitest';
import { readSourceControl } from './read-source-control';

const env = {
  SUPABASE_URL: 'https://source.example',
  SUPABASE_ANON_KEY: 'gateway-key',
  QUIZ_BATCH_WORKER_JWT: 'worker-jwt',
};

it('refuses an incomplete source response without certifying freshness', async () => {
  const fetchImpl = vi.fn(async () => Response.json({ confirmedAtMs: 1000 }));
  await expect(readSourceControl(env, 'event', fetchImpl)).rejects.toThrow();
  expect(fetchImpl).toHaveBeenCalledWith(
    new URL('/rest/v1/rpc/read_quiz_edge_source_control_v2', env.SUPABASE_URL),
    expect.objectContaining({
      headers: expect.objectContaining({
        apikey: 'gateway-key',
        Authorization: 'Bearer worker-jwt',
      }),
    })
  );
});

it('never sends the restricted worker JWT as the gateway API key', async () => {
  const fetchImpl = vi.fn();
  await expect(
    readSourceControl({ ...env, SUPABASE_ANON_KEY: ' ' }, 'event', fetchImpl)
  ).rejects.toThrow('Quiz control source unconfigured');
  expect(fetchImpl).not.toHaveBeenCalled();
});
