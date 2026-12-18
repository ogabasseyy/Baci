import { afterEach, expect, it, vi } from 'vitest';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';
import { admitPaidPhoneShopping } from './admit-paid-phone-shopping';

vi.mock('@/lib/tenant-rate-limit', () => ({ checkTenantRateLimit: vi.fn() }));
const check = vi.mocked(checkTenantRateLimit);
const merchantId = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  check.mockReset();
  vi.useRealTimers();
});

it('requires both merchant-scoped allowance windows', async () => {
  check.mockResolvedValue('allowed');
  await expect(admitPaidPhoneShopping(merchantId)).resolves.toBe(true);
  expect(check.mock.calls).toEqual([
    [
      'ekaette-phone-shopping:minute',
      merchantId,
      { maxRequests: 30, windowMs: 60_000 },
    ],
    [
      'ekaette-phone-shopping:hour',
      merchantId,
      { maxRequests: 240, windowMs: 3_600_000 },
    ],
  ]);
});

it.each([
  'denied',
  'unavailable',
] as const)('disables paid shopping if either window is %s', async (verdict) => {
  check.mockResolvedValueOnce('allowed').mockResolvedValueOnce(verdict);
  await expect(admitPaidPhoneShopping(merchantId)).resolves.toBe(false);
});

it('disables paid shopping when the limiter stalls', async () => {
  vi.useFakeTimers();
  check.mockImplementation(() => new Promise(() => {}));
  const result = admitPaidPhoneShopping(merchantId);
  await vi.advanceTimersByTimeAsync(900);
  await expect(result).resolves.toBe(false);
});

it('meters the web pilot separately from local shopping fallback', async () => {
  check.mockResolvedValue('allowed');
  expect(await admitPaidPhoneShopping(merchantId, 'vps')).toBe(true);
  expect(check.mock.calls).toEqual([
    [
      'ekaette-web-pilot:minute',
      merchantId,
      { maxRequests: 30, windowMs: 60000 },
    ],
    [
      'ekaette-web-pilot:hour',
      merchantId,
      { maxRequests: 240, windowMs: 3600000 },
    ],
  ]);
});
