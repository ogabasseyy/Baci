import { afterEach, expect, it, vi } from 'vitest';
import { createServiceClient } from '@/lib/supabase/service';
import { createSantaSavingsReviewQueue } from './santa-savings-review-queue';

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('refuses to open the queue without the worker secret', () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');

  expect(createSantaSavingsReviewQueue(new Headers())).toBeNull();
  expect(createServiceClient).not.toHaveBeenCalled();
});

it('exposes only queue operations and opens the database lazily', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const eq = vi.fn().mockResolvedValue({ error: null });
  const update = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ update });
  vi.mocked(createServiceClient).mockReturnValue({
    from,
  } as unknown as ReturnType<typeof createServiceClient>);
  const queue = createSantaSavingsReviewQueue(
    new Headers({ Authorization: 'Bearer synthetic-cron-key' })
  );

  expect(Object.keys(queue ?? {}).sort()).toEqual([
    'list',
    'markDelivered',
    'reserve',
    'rotate',
  ]);
  expect(createServiceClient).not.toHaveBeenCalled();
  await queue?.markDelivered('synthetic-goal', 42);
  expect(createServiceClient).toHaveBeenCalledWith();
  expect(from).toHaveBeenCalledWith('santa_savings_entries');
  expect(update).toHaveBeenCalledWith({ chatwoot_conversation_id: 42 });
  expect(eq).toHaveBeenCalledWith('goal_id', 'synthetic-goal');
});
