import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetStorefrontChatwootWidgetConfig = vi.fn();

vi.mock('@/lib/chatwoot/storefront-widget-config', () => ({
  getStorefrontChatwootWidgetConfig: (...args: unknown[]) =>
    mockGetStorefrontChatwootWidgetConfig(...args),
}));

import { resolveBridgeChatwootConfig } from './resolve-bridge-chatwoot-config';

const merchant = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'Acme Store',
  business_type: 'electronics',
  slug: 'acme',
  template_id: 'ogabassey',
  is_published: true,
};

describe('resolveBridgeChatwootConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('attaches storeSlug when Chatwoot widget config resolves and returns null when unconfigured or slugless', () => {
    mockGetStorefrontChatwootWidgetConfig.mockReturnValue({
      platformOrigin: 'https://chat.usebaci.com',
      storefrontOrigin: 'https://acme.usebaci.com',
      websiteToken: 'tok-1',
      checkoutEnabled: false,
    });

    expect(resolveBridgeChatwootConfig(merchant)).toEqual({
      platformOrigin: 'https://chat.usebaci.com',
      storefrontOrigin: 'https://acme.usebaci.com',
      websiteToken: 'tok-1',
      checkoutEnabled: false,
      storeSlug: 'acme',
    });
    expect(resolveBridgeChatwootConfig({ ...merchant, slug: '' })).toBeNull();

    mockGetStorefrontChatwootWidgetConfig.mockReturnValue(null);
    expect(resolveBridgeChatwootConfig(merchant)).toBeNull();
  });
});
