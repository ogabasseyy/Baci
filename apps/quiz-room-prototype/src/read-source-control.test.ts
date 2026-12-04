import { expect, it, vi } from 'vitest';
import { readSourceControl } from './read-source-control';

it('refuses an incomplete source response without certifying freshness', async () => {
  const fetchImpl = vi.fn(async () => Response.json({ confirmedAtMs: 1000 }));
  await expect(
    readSourceControl(
      { SUPABASE_URL: 'https://source.example', QUIZ_BATCH_WORKER_JWT: 'test' },
      'e',
      fetchImpl
    )
  ).rejects.toThrow();
});
