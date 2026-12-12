import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

const reconcile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/gift-cards/petrock-reconciliation', () => ({
  reconcileGiftCardPilotOrder: reconcile,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  reconcile.mockReset();
});

it('refuses a request without the cron secret', async () => {
  const request = new Request(
    'https://ogabassey.com/api/cron/reconcile-gift-card-pilot'
  );
  expect((await GET(request)).status).toBe(401);
  expect(reconcile).not.toHaveBeenCalled();
});

it('checks the configured order even while buying is disabled', async () => {
  const id = '50000000-0000-4000-8000-000000000001';
  vi.stubEnv('CRON_SECRET', 'cron-test');
  vi.stubEnv('GIFT_CARD_PILOT_ORDER_ID', id);
  vi.stubEnv('OGABASSEY_GIFT_CARD_PILOT', 'false');
  reconcile.mockResolvedValue({ status: 'captured', replay: '[redacted]' });
  const request = new Request(
    'https://ogabassey.com/api/cron/reconcile-gift-card-pilot',
    {
      headers: { authorization: 'Bearer cron-test' },
    }
  );
  const response = await GET(request);
  expect(await response.json()).toEqual({ status: 'captured' });
  expect(reconcile).toHaveBeenCalledWith(id);
});

it('refuses to reconcile a malformed pilot order ID', async () => {
  vi.stubEnv('CRON_SECRET', 'cron-test');
  vi.stubEnv('GIFT_CARD_PILOT_ORDER_ID', 'invalid-id');
  const response = await GET(
    new Request('https://ogabassey.com/api/cron/reconcile-gift-card-pilot', {
      headers: { authorization: 'Bearer cron-test' },
    })
  );

  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    status: 'configuration_unavailable',
  });
  expect(reconcile).not.toHaveBeenCalled();
});
