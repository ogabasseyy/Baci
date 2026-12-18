import { describe, expect, it } from 'vitest';
import { getChatwootWidgetConfigKey } from './chatwoot-widget-config';

const validConfig = {
  platformOrigin: 'https://support.example.com',
  storefrontOrigin: 'https://shop.example.com',
  websiteToken: 'public-widget-token-123456',
  storeSlug: 'shop',
};

describe('getChatwootWidgetConfigKey', () => {
  it('returns the canonical key for valid HTTPS configs', () => {
    expect(getChatwootWidgetConfigKey(validConfig)).toBe(
      'https://support.example.com|https://shop.example.com|public-widget-token-123456'
    );
  });

  it('rejects null, non-HTTPS origins, paths, short tokens, and empty slugs', () => {
    expect(getChatwootWidgetConfigKey(null)).toBe('');
    expect(
      getChatwootWidgetConfigKey({
        ...validConfig,
        platformOrigin: 'http://support.example.com',
      })
    ).toBe('');
    expect(
      getChatwootWidgetConfigKey({
        ...validConfig,
        storefrontOrigin: 'https://shop.example.com/sub',
      })
    ).toBe('');
    expect(
      getChatwootWidgetConfigKey({
        ...validConfig,
        websiteToken: 'short',
      })
    ).toBe('');
    expect(
      getChatwootWidgetConfigKey({
        ...validConfig,
        storeSlug: '',
      })
    ).toBe('');
  });
});
