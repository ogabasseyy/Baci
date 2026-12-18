import { prefetchDNS } from 'react-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_CDN_ORIGIN } from './storefront-origins';
import { prefetchOgabasseyCdnDns } from './storefront-resource-hints';

vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    prefetchDNS: vi.fn(),
  };
});

describe('prefetchOgabasseyCdnDns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prefetches DNS for OGABASSEY_CDN_ORIGIN once', () => {
    prefetchOgabasseyCdnDns();

    expect(prefetchDNS).toHaveBeenCalledTimes(1);
    expect(prefetchDNS).toHaveBeenCalledWith(OGABASSEY_CDN_ORIGIN);
  });
});
