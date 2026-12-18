import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  stagingEnabled: vi.fn(() => false),
  environment: vi.fn<() => 'staging' | 'production' | null>(() => 'production'),
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock('./environment', () => ({
  resolveOxygenEnvironment: mocks.environment,
}));

import { isChatOxygenMerchantAvailable } from './chat-availability';

describe('isChatOxygenMerchantAvailable', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    mocks.stagingEnabled.mockReturnValue(false);
    mocks.environment.mockReturnValue('production');
  });

  it('allows staging override in local dev without calling RPC', async () => {
    mocks.stagingEnabled.mockReturnValue(true);
    const rpc = vi.fn();
    await expect(
      isChatOxygenMerchantAvailable({ rpc }, 'merchant-1')
    ).resolves.toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns false when production runtime env flag is off', async () => {
    vi.stubEnv('OXYGEN_PRODUCTION_RUNTIME_ENABLED', 'false');
    const rpc = vi.fn();
    await expect(
      isChatOxygenMerchantAvailable({ rpc }, 'merchant-1')
    ).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('checks oxygen_storefront_pilot_available RPC in production', async () => {
    vi.stubEnv('OXYGEN_PRODUCTION_RUNTIME_ENABLED', 'true');
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'db error' } });

    await expect(
      isChatOxygenMerchantAvailable({ rpc }, 'merchant-1')
    ).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('oxygen_storefront_pilot_available', {
      p_merchant_id: 'merchant-1',
    });

    await expect(
      isChatOxygenMerchantAvailable({ rpc }, 'merchant-2')
    ).resolves.toBe(false);
    await expect(
      isChatOxygenMerchantAvailable({ rpc }, 'merchant-3')
    ).resolves.toBe(false);
  });
});
