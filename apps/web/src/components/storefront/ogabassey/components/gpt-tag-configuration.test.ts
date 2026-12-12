import { beforeEach, describe, expect, it, vi } from 'vitest';

async function loadConfiguration() {
  vi.resetModules();
  return import('./gpt-tag-configuration');
}

describe('gpt-tag-configuration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    window.dataLayer = [];
    Reflect.deleteProperty(window, 'gtag');
    delete (window as { googletag?: typeof window.googletag }).googletag;
  });

  it('retains the latest path before the ad runtime loads without creating a tag', async () => {
    vi.resetModules();
    const { setGoogleAdManagerPath } = await import('./gpt-page-path');
    setGoogleAdManagerPath('/smartphones/iphone-14');
    setGoogleAdManagerPath('/ogabassey/quiz');
    expect(window.googletag).toBeUndefined();
    const { configureGoogleTagServices } = await import('./gpt-tag-configuration');
    const setConfig = vi.fn();
    window.googletag = {
      cmd: { push: (callback: () => void) => callback() },
      enableServices: vi.fn(),
      pubads: () => ({}),
      setConfig,
    } as unknown as typeof window.googletag;
    await new Promise<void>(configureGoogleTagServices);
    expect(setConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      targeting: expect.objectContaining({ path: '/ogabassey/quiz' }),
    }));
  });

  it('configures GPT page settings through setConfig before enabling services', async () => {
    const pubAdsService = {
      collapseEmptyDivs: vi.fn(),
      enableSingleRequest: vi.fn(),
      setTargeting: vi.fn(),
    };
    const setConfig = vi.fn();
    const enableServices = vi.fn();

    window.googletag = {
      cmd: {
        push: (callback: () => void) => {
          callback();
          return 1;
        },
      },
      enableServices,
      pubads: vi.fn(() => pubAdsService),
      setConfig,
    } as unknown as typeof window.googletag;

    const { configureGoogleTagServices } = await loadConfiguration();
    await new Promise<void>((resolve) => {
      configureGoogleTagServices(resolve);
    });

    expect(setConfig).toHaveBeenCalledWith({
      collapseDiv: 'ON_NO_FILL',
      singleRequest: true,
    });
    expect(setConfig).toHaveBeenCalledWith({
      pps: {
        taxonomies: {
          IAB_CONTENT_2_2: {
            values: ['596', '632'],
          },
        },
      },
      targeting: {
        brand: null,
        category: null,
        page_type: 'home',
        path: '/',
      },
    });
    expect(pubAdsService.enableSingleRequest).not.toHaveBeenCalled();
    expect(pubAdsService.collapseEmptyDivs).not.toHaveBeenCalled();
    expect(pubAdsService.setTargeting).not.toHaveBeenCalled();
    expect(enableServices).toHaveBeenCalledOnce();
  });

  it('updates path targeting through setConfig after services are configured', async () => {
    const pubAdsService = {
      collapseEmptyDivs: vi.fn(),
      enableSingleRequest: vi.fn(),
      setTargeting: vi.fn(),
    };
    const setConfig = vi.fn();

    window.googletag = {
      cmd: {
        push: (callback: () => void) => {
          callback();
          return 1;
        },
      },
      enableServices: vi.fn(),
      pubads: vi.fn(() => pubAdsService),
      setConfig,
    } as unknown as typeof window.googletag;

    const { configureGoogleTagServices, setGoogleAdManagerPath } =
      await loadConfiguration();

    await new Promise<void>((resolve) => {
      configureGoogleTagServices(resolve);
    });
    setGoogleAdManagerPath('/ogabassey/quiz');

    expect(setConfig).toHaveBeenLastCalledWith({
      pps: {
        taxonomies: {
          IAB_CONTENT_2_2: {
            values: ['596', '632'],
          },
        },
      },
      targeting: {
        brand: null,
        category: null,
        page_type: 'quiz',
        path: '/ogabassey/quiz',
      },
    });
    expect(pubAdsService.setTargeting).not.toHaveBeenCalled();
  });

  it('falls back to legacy GPT settings when setConfig is unavailable', async () => {
    const clearTargeting = vi.fn();
    const pubAdsService = {
      clearTargeting,
      collapseEmptyDivs: vi.fn(),
      enableSingleRequest: vi.fn(),
      setTargeting: vi.fn(),
    };

    window.googletag = {
      cmd: {
        push: (callback: () => void) => {
          callback();
          return 1;
        },
      },
      enableServices: vi.fn(),
      pubads: vi.fn(() => pubAdsService),
    } as unknown as typeof window.googletag;

    const { configureGoogleTagServices } = await loadConfiguration();
    await new Promise<void>((resolve) => {
      configureGoogleTagServices(resolve);
    });

    expect(pubAdsService.enableSingleRequest).toHaveBeenCalledOnce();
    expect(pubAdsService.collapseEmptyDivs).toHaveBeenCalledOnce();
    expect(pubAdsService.setTargeting).toHaveBeenCalledWith('path', '/');
    expect(pubAdsService.setTargeting).toHaveBeenCalledWith(
      'page_type',
      'home'
    );
    expect(clearTargeting).toHaveBeenCalledWith('brand');
    expect(clearTargeting).toHaveBeenCalledWith('category');
  });

  it('syncs Consent Mode v2 defaults and stored marketing consent before GPT services run', async () => {
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        analytics: true,
        functional: true,
        marketing: true,
        necessary: true,
        timestamp: '2026-11-28T00:00:00Z',
      })
    );

    const { configureGoogleTagServices, ensureAdConsentModeSynced } =
      await loadConfiguration();

    const enableServices = vi.fn(() => {
      const entries = window.dataLayer.map((entry) =>
        Array.from(entry as ArrayLike<unknown>)
      );
      expect(entries).toContainEqual([
        'consent',
        'update',
        expect.objectContaining({
          ad_personalization: 'granted',
          ad_storage: 'granted',
          ad_user_data: 'granted',
        }),
      ]);
    });

    window.googletag = {
      cmd: { push: (callback: () => void) => callback() },
      enableServices,
      pubads: vi.fn(() => ({
        collapseEmptyDivs: vi.fn(),
        enableSingleRequest: vi.fn(),
        setTargeting: vi.fn(),
      })),
      setConfig: vi.fn(),
    } as unknown as typeof window.googletag;

    ensureAdConsentModeSynced();
    await new Promise<void>((resolve) => {
      configureGoogleTagServices(resolve);
    });

    expect(enableServices).toHaveBeenCalledOnce();
  });
});
