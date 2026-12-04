import { expect, it, vi } from 'vitest';
import { validateJumiaSelfAuthorization } from '@/lib/jumia/self-authorization';

it('refuses a retained exchange without a persistence callback before consuming rotating credentials', async () => {
  const exchange = vi.fn().mockRejectedValue(new Error('unexpected exchange'));
  await expect(
    validateJumiaSelfAuthorization(
      { clientId: 'synthetic', refreshToken: 'synthetic' },
      { retained: { exchange, shops: vi.fn() } } as never
    )
  ).rejects.toThrow('rotation persistence');
  expect(exchange).not.toHaveBeenCalled();
});
