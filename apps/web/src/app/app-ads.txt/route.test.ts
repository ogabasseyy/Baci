import { describe, expect, it } from 'vitest';
import { GET } from './route';

function requestForHost(host?: string): Request {
  return new Request('https://example.test/app-ads.txt', {
    headers: host === undefined ? {} : { host },
  });
}

describe('platform app-ads.txt route', () => {
  it('serves plain text with host-scoped caching headers', () => {
    const response = GET(requestForHost('unknown-merchant.com'));

    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=3600, s-maxage=86400'
    );
    expect(response.headers.get('vary')).toBe('Host');
  });

  it('serves OwnerDomain and Google, Meta, and Pangle seller records on Ogabassey hosts', async () => {
    for (const host of [
      'ogabassey.com',
      'www.ogabassey.com',
      'ogabassey.usebaci.com',
      'Ogabassey.com:443',
      'ogabassey.com.',
    ]) {
      const response = GET(requestForHost(host));
      const text = await response.text();
      const lines = text.trimEnd().split('\n');

      expect(text.endsWith('\n')).toBe(true);
      expect(lines).toContain('OwnerDomain=ogabassey.com');
      expect(lines).toContain(
        'google.com, pub-9332275663101466, DIRECT, f08c47fec0942fa0'
      );
      expect(lines).toContain(
        'facebook.com, 1054270291888107, DIRECT, c3e20eee3f780d68'
      );
      expect(lines).toContain(
        'facebook.com, 1174419901592284, DIRECT, c3e20eee3f780d68'
      );
      expect(lines).toContain(
        'facebook.com, 2040738753978508, DIRECT, c3e20eee3f780d68'
      );
      expect(lines).toContain('pangleglobal.com, 5047615, DIRECT');
      expect(lines).toContain(
        'opera.com, pub13738037153024, RESELLER, 55a0c5fd61378de3'
      );
      expect(lines).toContain('bidease.com, P29k1jy31F0H, RESELLER');
      expect(lines).toHaveLength(19);
    }
  });

  it('validates every Ogabassey data record conforms to IAB app-ads.txt syntax', async () => {
    const response = GET(requestForHost('ogabassey.com'));
    const lines = (await response.text()).trimEnd().split('\n');
    const [ownerLine, ...sellerLines] = lines;

    expect(ownerLine).toBe('OwnerDomain=ogabassey.com');
    for (const line of sellerLines) {
      expect(line).toMatch(
        /^[a-z0-9.-]+, [A-Za-z0-9_-]+, (DIRECT|RESELLER)(, [a-f0-9]{16})?$/
      );
    }
  });

  it('serves only the platform AdMob line on usebaci.com and non-Ogabassey subdomains', async () => {
    for (const host of ['usebaci.com', 'cool-merchant.usebaci.com']) {
      const response = GET(requestForHost(host));
      const text = await response.text();

      expect(text).toBe(
        'google.com, pub-9332275663101466, DIRECT, f08c47fec0942fa0\n'
      );
      expect(text).not.toContain('OwnerDomain=ogabassey.com');
      expect(text).not.toContain('pangleglobal.com');
      expect(text).not.toContain('facebook.com');
    }
  });

  it('returns the no-sellers stub for unrecognized, missing, or malformed hosts', async () => {
    for (const host of [
      undefined,
      '',
      'some-third-party-store.com',
      'ogabassey.com, evil.example',
      'x@ogabassey.com',
      'ogabassey.com/evil',
      'ogabassey.com?x=1',
      'ogabassey.com#frag',
      'http://bad-host',
    ]) {
      const response = GET(requestForHost(host));
      await expect(response.text()).resolves.toBe(
        '# No authorized digital sellers are configured for this storefront.\n'
      );
    }
  });
});
