import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindRetainedJumiaWebClient } from './bind-retained-jumia-web-client';
import { JumiaClient } from './client';

const mock = vi.hoisted(() => ({
  selected: undefined as boolean | undefined,
  reserve: vi.fn(),
  send: vi.fn(),
}));
vi.mock('./retained-web-quota-enabled', async (load) => {
  const original = await load<{ retainedWebQuotaEnabled: boolean }>();
  return {
    get retainedWebQuotaEnabled() {
      return mock.selected ?? original.retainedWebQuotaEnabled;
    },
  };
});
vi.mock('./jumia-quota-client', () => ({
  reserveJumiaRequestSlot: mock.reserve,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mock.send,
}));
vi.mock('@/env', () => ({
  getJumiaEnvironment: () => 'production',
  getJumiaClientId: () => 'synthetic-client',
}));
const signal = new AbortController().signal;
const client = (shopId = 'shop', expires = 3_600_000) =>
  new JumiaClient({
    integrationId: 'integration',
    merchantId: 'merchant',
    shopId,
    marketplaceKey: 'jumia-ng',
    countryCode: 'NG',
    environment: 'production',
    tokenExpiresAt: new Date(Date.now() + expires),
    refreshToken: 'synthetic-refresh',
    accessToken: 'synthetic-access',
    clientId: 'synthetic-client',
  });
describe('retained Web quota binding', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.selected = true;
    vi.stubEnv('JUMIA_ENVIRONMENT', 'production');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ legacy: true }))
    );
    mock.reserve.mockResolvedValue({ consume: () => true });
    mock.send.mockResolvedValue(Response.json({ selected: true }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it('keeps the actual source switch off and leaves the historical client unchanged', async () => {
    mock.selected = undefined;
    const c = client();
    expect(bindRetainedJumiaWebClient(c, 'categories', signal)).toBe(false);
    await expect(
      c.request('GET', '/catalog/categories?page=1')
    ).resolves.toEqual({ legacy: true });
    expect(fetch).toHaveBeenCalledOnce();
    expect(mock.reserve).not.toHaveBeenCalled();
  });
  it('uses a still-current token inside the legacy refresh buffer without invoking refresh', async () => {
    const c = client('shop', 90_000);
    expect(bindRetainedJumiaWebClient(c, 'categories', signal)).toBe(true);
    await expect(
      c.request('GET', '/catalog/categories?page=1')
    ).resolves.toEqual({ selected: true });
    expect(mock.send).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    'mismatched environment',
    'missing environment',
    'placeholder shop',
    'expired credential',
  ])('leaves a selected client closed even when its caller retains the object after %s', async (failure) => {
    const c = client(
      failure === 'placeholder shop' ? 'oauth' : 'shop',
      failure === 'expired credential' ? -1 : 3_600_000
    );
    if (failure === 'mismatched environment')
      vi.stubEnv('JUMIA_ENVIRONMENT', 'staging');
    if (failure === 'missing environment')
      vi.stubEnv('JUMIA_ENVIRONMENT', undefined);
    expect(() => bindRetainedJumiaWebClient(c, 'categories', signal)).toThrow(
      expect.objectContaining({ phase: 'not-sent' })
    );
    await expect(
      c.request('GET', '/catalog/categories?page=1')
    ).rejects.toMatchObject({ phase: 'not-sent' });
    expect(fetch).not.toHaveBeenCalled();
    expect(mock.send).not.toHaveBeenCalled();
    expect(mock.reserve).not.toHaveBeenCalled();
  });
});
