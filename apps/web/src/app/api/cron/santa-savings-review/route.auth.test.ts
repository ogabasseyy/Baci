import { afterEach, expect, it, vi } from 'vitest';
import { deliverSantaSavingsCase } from '@/lib/chatwoot/santa-savings-review';
import { createServiceClient } from '@/lib/supabase/service';
import { GET, HEAD } from './route';

vi.mock('@/lib/chatwoot/santa-savings-review', () => ({
  deliverSantaSavingsCase: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it('rejects HEAD without starting a worker, even with the cron secret', () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const response = HEAD(
    new Request('https://example.invalid/cron', {
      method: 'HEAD',
      headers: { Authorization: 'Bearer synthetic-cron-key' },
    })
  );
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toBe('GET');
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(createServiceClient).not.toHaveBeenCalled();
  expect(deliverSantaSavingsCase).not.toHaveBeenCalled();
});

it('requires the cron secret before opening a database client', async () => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-key');
  const response = await GET(new Request('https://example.invalid/cron'));
  expect(response.status).toBe(401);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(createServiceClient).not.toHaveBeenCalled();
});
