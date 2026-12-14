import { afterEach, expect, it, vi } from 'vitest';
import { checkTenantRateLimit } from '@/lib/tenant-rate-limit';
import { tryOgabasseyVpsChat } from './ogabassey-vps-chat';
import { headers, input, messages } from './ogabassey-vps-chat.test-support';

vi.mock('@/lib/tenant-rate-limit', () => ({ checkTenantRateLimit: vi.fn() }));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  'denied',
  'unavailable',
] as const)('avoids the VPS and lets the local assistant respond when the distributed budget is %s', async (verdict) => {
  vi.stubEnv('NEXT_PUBLIC_OGABASSEY_DIRECT_CHAT', 'true');
  vi.stubEnv('OGABASSEY_VPS_CHAT_ENABLED', 'true');
  vi.stubEnv('OGABASSEY_VPS_CHAT_TOKEN', 'x'.repeat(64));
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  vi.mocked(checkTenantRateLimit)
    .mockResolvedValueOnce('allowed')
    .mockResolvedValueOnce(verdict);
  const req = new Request('https://ogabassey.com/api/chat', {
    method: 'POST',
    headers,
  });
  expect(await tryOgabasseyVpsChat(req, messages, input, 24000)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  expect(checkTenantRateLimit).toHaveBeenCalledWith(
    'ekaette-web-pilot:hour',
    input.merchantId,
    expect.any(Object)
  );
});
