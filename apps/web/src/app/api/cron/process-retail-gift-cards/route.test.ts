import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const work = vi.hoisted(() => vi.fn());
vi.mock('@/lib/gift-cards/retail-worker', () => ({
  processRetailGiftCardQueue: work,
}));
afterEach(() => {
  work.mockReset();
  vi.unstubAllEnvs();
});
const request = (secret: string) =>
  new Request('https://test.example', {
    headers: { Authorization: `Bearer ${secret}` },
  });

it('rejects unauthenticated calls before creating a provider client', async () => {
  vi.stubEnv('CRON_SECRET', 'fixture-cron-secret');
  expect((await GET(request('invalid'))).status).toBe(401);
  expect(work).not.toHaveBeenCalled();
});

it('reports a bounded queue result to the authenticated scheduler', async () => {
  vi.stubEnv('CRON_SECRET', 'fixture-cron-secret');
  work.mockResolvedValue({ status: 'ok', checked: 8, failed: 0 });
  const response = await GET(request('fixture-cron-secret'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    status: 'ok',
    checked: 8,
    failed: 0,
  });
});
