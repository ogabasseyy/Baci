import { describe, expect, it } from 'vitest';
import { PLATFORM_CONFIG } from '@/config/platform';
import { metadata as aboutMetadata } from './about/page';
import { metadata as contactMetadata } from './contact/page';
import { metadata as privacyMetadata } from './privacy/page';
import { metadata as termsMetadata } from './terms/page';

describe('platform public pages canonical metadata', () => {
  it('declares explicit self-referencing canonical URLs', () => {
    expect(aboutMetadata.alternates?.canonical).toBe(
      `${PLATFORM_CONFIG.url}/about`
    );
    expect(contactMetadata.alternates?.canonical).toBe(
      `${PLATFORM_CONFIG.url}/contact`
    );
    expect(privacyMetadata.alternates?.canonical).toBe(
      `${PLATFORM_CONFIG.url}/privacy`
    );
    expect(termsMetadata.alternates?.canonical).toBe(
      `${PLATFORM_CONFIG.url}/terms`
    );
  });
});
