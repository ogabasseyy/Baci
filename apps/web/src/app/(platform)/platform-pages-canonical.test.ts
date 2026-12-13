import { afterEach, describe, expect, it, vi } from 'vitest';

describe('platform public pages canonical metadata', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('declares explicit self-referencing canonical URLs without double slashes when NEXT_PUBLIC_SITE_URL has a trailing slash', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://usebaci.com/');
    vi.resetModules();

    const [
      { metadata: aboutMetadata },
      { metadata: contactMetadata },
      { metadata: privacyMetadata },
      { metadata: termsMetadata },
    ] = await Promise.all([
      import('./about/page'),
      import('./contact/page'),
      import('./privacy/page'),
      import('./terms/page'),
    ]);

    expect(aboutMetadata.alternates?.canonical).toBe(
      'https://usebaci.com/about'
    );
    expect(contactMetadata.alternates?.canonical).toBe(
      'https://usebaci.com/contact'
    );
    expect(privacyMetadata.alternates?.canonical).toBe(
      'https://usebaci.com/privacy'
    );
    expect(termsMetadata.alternates?.canonical).toBe(
      'https://usebaci.com/terms'
    );
  });
});
