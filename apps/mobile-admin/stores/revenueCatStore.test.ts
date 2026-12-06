import type { PurchasesPackage } from 'react-native-purchases';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockCaptureAdminException = vi.hoisted(() => vi.fn());

const mockPurchases = vi.hoisted(() => ({
  addCustomerInfoUpdateListener: vi.fn(),
  configure: vi.fn(),
  getCustomerInfo: vi.fn(),
  getOfferings: vi.fn(),
  isConfigured: vi.fn(),
  purchasePackage: vi.fn(),
  removeCustomerInfoUpdateListener: vi.fn(),
  restorePurchases: vi.fn(),
  setLogHandler: vi.fn(),
}));

let nativeConfigured = false;

function mockNativeRuntime({ isDevice }: { isDevice: boolean }) {
  vi.doMock('react-native-purchases', () => ({
    default: mockPurchases,
  }));
  vi.doMock('expo-device', () => ({
    isDevice,
  }));
  vi.doMock('@/config/runtime-platform', () => ({
    getRuntimePlatform: () => 'android',
    isRuntimePlatform: (platform: string) => platform === 'android',
    selectRuntimePlatform: <T>(options: { android?: T; default?: T }) =>
      options.android ?? options.default,
  }));
  vi.doMock('@/services/analytics-core', () => ({
    captureAdminException: mockCaptureAdminException,
  }));
}

describe('useRevenueCatStore', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    nativeConfigured = false;
    mockPurchases.isConfigured.mockImplementation(async () => nativeConfigured);
    mockPurchases.configure.mockImplementation(() => {
      nativeConfigured = true;
    });
    vi.stubGlobal('__DEV__', true);
    process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID = 'android-key';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID;
  });

  it('skips native purchases initialization on development emulators', async () => {
    mockNativeRuntime({ isDevice: false });
    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();

    const state = useRevenueCatStore.getState();
    expect(mockPurchases.configure).not.toHaveBeenCalled();
    expect(mockPurchases.getCustomerInfo).not.toHaveBeenCalled();
    expect(mockPurchases.getOfferings).not.toHaveBeenCalled();
    expect(state.isInitialized).toBe(true);
    expect(state.isInitializing).toBe(false);
    expect(state.isLoading).toBe(false);
    expect(state.error).toBeNull();
  });

  it('initializes native purchases on development real devices and trims API keys', async () => {
    process.env.EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID = '  android-key  \n';
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({ current: null });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(undefined);
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();

    expect(mockPurchases.configure).toHaveBeenCalledWith({
      apiKey: 'android-key',
    });
    expect(mockPurchases.setLogHandler).toHaveBeenCalledTimes(1);
    expect(mockPurchases.getCustomerInfo).toHaveBeenCalledTimes(1);
    expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);
    expect(useRevenueCatStore.getState().isInitialized).toBe(true);
  });

  it('preserves pro status and reports offerings errors without saying Native module configuration failed', async () => {
    const customerInfo = { entitlements: { active: { baci_pro: {} } } };
    mockPurchases.getCustomerInfo.mockResolvedValue(customerInfo);
    mockPurchases.getOfferings.mockRejectedValue(
      Object.assign(new Error('Failed to fetch StoreKit products'), {
        code: 23,
        readableErrorCode: 'CONFIGURATION_ERROR',
      })
    );
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();

    const state = useRevenueCatStore.getState();
    expect(state.isPro).toBe(true);
    expect(state.customerInfo).toEqual(customerInfo);
    expect(state.currentOffering).toBeNull();
    expect(state.error).toBe('Plans are temporarily unavailable');
    expect(state.error).not.toContain('Native module configuration failed');
    expect(mockCaptureAdminException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'revenuecat',
        platform: 'android',
        revenuecat_code: 23,
        revenuecat_readable_code: 'CONFIGURATION_ERROR',
        stage: 'offerings',
      })
    );
  });

  it('reports configure errors cleanly and allows reload to retry configuration', async () => {
    const offeringWithPackages = {
      availablePackages: [{ identifier: 'monthly' }],
      identifier: 'default',
    };
    mockPurchases.configure
      .mockImplementationOnce(() => {
        throw new Error('Bridge configure failed');
      })
      .mockImplementationOnce(() => {
        nativeConfigured = true;
      });
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({
      current: offeringWithPackages,
    });
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();

    expect(useRevenueCatStore.getState().error).toBe(
      'Plans are temporarily unavailable'
    );
    expect(mockCaptureAdminException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'revenuecat',
        platform: 'android',
        stage: 'configure',
      })
    );

    await useRevenueCatStore.getState().reload();

    expect(mockPurchases.configure).toHaveBeenCalledTimes(2);
    expect(useRevenueCatStore.getState().currentOffering).toEqual(
      offeringWithPackages
    );
    expect(useRevenueCatStore.getState().error).toBeNull();
  });

  it('does not reconfigure native SDK on cleanup/re-initialize or reload and detaches listeners', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({ current: null });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(undefined);
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();
    const firstListener =
      mockPurchases.addCustomerInfoUpdateListener.mock.calls[0]?.[0];

    useRevenueCatStore.getState().cleanup();
    expect(mockPurchases.removeCustomerInfoUpdateListener).toHaveBeenCalledWith(
      firstListener
    );

    await useRevenueCatStore.getState().initialize();
    await useRevenueCatStore.getState().reload();

    expect(mockPurchases.configure).toHaveBeenCalledTimes(1);
    expect(
      mockPurchases.removeCustomerInfoUpdateListener
    ).toHaveBeenCalledTimes(2);
  });

  it('ignores concurrent reload calls while initialization is in flight', async () => {
    let resolveOfferings!: (value: { current: null }) => void;
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOfferings = resolve;
        })
    );
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    const initPromise = useRevenueCatStore.getState().initialize();
    await vi.waitFor(() => {
      expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);
    });
    await useRevenueCatStore.getState().reload();

    expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);

    resolveOfferings({ current: null });
    await initPromise;
  });

  it('returns cancelled purchase status without store errors when user cancels', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({ current: null });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(vi.fn());
    mockPurchases.purchasePackage.mockRejectedValue({
      message: 'Cancelled by user',
      userCancelled: true,
    });
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');
    await useRevenueCatStore.getState().initialize();

    const purchasePackage = {
      product: { identifier: 'pro_monthly' },
    } as unknown as PurchasesPackage;
    const result = await useRevenueCatStore
      .getState()
      .purchasePackage(purchasePackage);

    expect(result).toEqual({ status: 'cancelled' });
    expect(useRevenueCatStore.getState().error).toBeNull();
    expect(useRevenueCatStore.getState().isLoading).toBe(false);
  });

  it('returns error purchase status and sets store error on non-cancelled failures', async () => {
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({ current: null });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(vi.fn());
    mockPurchases.purchasePackage.mockRejectedValue({
      message: 'Purchase failed',
      userCancelled: false,
    });
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');
    await useRevenueCatStore.getState().initialize();

    const purchasePackage = {
      product: { identifier: 'pro_monthly' },
    } as unknown as PurchasesPackage;
    const result = await useRevenueCatStore
      .getState()
      .purchasePackage(purchasePackage);

    expect(result).toEqual({
      error: 'Purchase failed',
      status: 'error',
    });
    expect(useRevenueCatStore.getState().error).toBe('Purchase failed');
    expect(useRevenueCatStore.getState().isLoading).toBe(false);
  });

  it('reload re-fetches offerings after an initially empty offering', async () => {
    const offeringWithPackages = {
      availablePackages: [{ identifier: 'monthly' }],
      identifier: 'default',
    };
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings
      .mockResolvedValueOnce({ current: null })
      .mockResolvedValueOnce({ current: offeringWithPackages });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(vi.fn());
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();
    expect(useRevenueCatStore.getState().currentOffering).toBeNull();

    await useRevenueCatStore.getState().reload();

    expect(mockPurchases.configure).toHaveBeenCalledTimes(1);
    expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(2);
    expect(useRevenueCatStore.getState().currentOffering).toEqual(
      offeringWithPackages
    );
    expect(useRevenueCatStore.getState().isInitialized).toBe(true);
    expect(useRevenueCatStore.getState().isLoading).toBe(false);
    expect(useRevenueCatStore.getState().error).toBeNull();
  });

  it('prevents superseded initialization A from overwriting initialization B after cleanup', async () => {
    let resolveOfferingsA!: (value: { current: unknown }) => void;
    let resolveOfferingsB!: (value: { current: unknown }) => void;
    const staleOffering = {
      availablePackages: [{ identifier: 'stale' }],
      identifier: 'stale',
    };
    const freshOffering = {
      availablePackages: [{ identifier: 'fresh' }],
      identifier: 'fresh',
    };

    mockPurchases.getCustomerInfo
      .mockResolvedValueOnce({ entitlements: { active: {} } })
      .mockResolvedValueOnce({ entitlements: { active: { baci_pro: {} } } });
    mockPurchases.getOfferings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOfferingsA = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOfferingsB = resolve;
          })
      );
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    const initAPromise = useRevenueCatStore.getState().initialize();
    await vi.waitFor(() => {
      expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);
    });

    useRevenueCatStore.getState().cleanup();
    const initBPromise = useRevenueCatStore.getState().initialize();
    await vi.waitFor(() => {
      expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(2);
    });

    resolveOfferingsA({ current: staleOffering });
    await initAPromise;

    expect(useRevenueCatStore.getState().isInitializing).toBe(true);
    expect(useRevenueCatStore.getState().currentOffering).toBeNull();

    resolveOfferingsB({ current: freshOffering });
    await initBPromise;

    expect(useRevenueCatStore.getState().isInitialized).toBe(true);
    expect(useRevenueCatStore.getState().isInitializing).toBe(false);
    expect(useRevenueCatStore.getState().isPro).toBe(true);
    expect(useRevenueCatStore.getState().currentOffering).toEqual(
      freshOffering
    );
  });

  it('preserves newer listener customer info when offerings resolve after a listener update', async () => {
    let resolveOfferings!: (value: { current: unknown }) => void;
    let capturedListener:
      | ((info: { entitlements: { active: Record<string, unknown> } }) => void)
      | undefined;
    const offering = {
      availablePackages: [{ identifier: 'monthly' }],
      identifier: 'default',
    };
    const activeInfo = { entitlements: { active: { baci_pro: {} } } };

    mockPurchases.addCustomerInfoUpdateListener.mockImplementation((cb) => {
      capturedListener = cb;
      return undefined;
    });
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOfferings = resolve;
        })
    );
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    const initPromise = useRevenueCatStore.getState().initialize();
    await vi.waitFor(() => {
      expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);
    });

    capturedListener?.(activeInfo);
    expect(useRevenueCatStore.getState().isPro).toBe(true);

    resolveOfferings({ current: offering });
    await initPromise;

    expect(useRevenueCatStore.getState().isPro).toBe(true);
    expect(useRevenueCatStore.getState().customerInfo).toEqual(activeInfo);
    expect(useRevenueCatStore.getState().currentOffering).toEqual(offering);
  });

  it('still loads offerings, logs customer_info, and leaves entitlements unchanged when getCustomerInfo fails on initialize', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pricedOffering = {
      availablePackages: [
        {
          identifier: '$rc_monthly',
          packageType: 'MONTHLY',
          product: {
            identifier: 'baci_pro_monthly',
            priceString: '₦5,000',
          },
        },
        {
          identifier: '$rc_annual',
          packageType: 'ANNUAL',
          product: {
            identifier: 'baci_pro_yearly',
            priceString: '₦50,000',
          },
        },
      ],
      identifier: 'default',
    };
    mockPurchases.getCustomerInfo.mockRejectedValue(
      Object.assign(new Error('Subscriber lookup timed out'), {
        code: 'NETWORK_ERROR',
        readableErrorCode: 'NETWORK_ERROR',
      })
    );
    mockPurchases.getOfferings.mockResolvedValue({ current: pricedOffering });
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();

    const state = useRevenueCatStore.getState();
    expect(mockPurchases.getOfferings).toHaveBeenCalledTimes(1);
    expect(state.currentOffering).toEqual(pricedOffering);
    expect(state.isPro).toBe(false);
    expect(state.customerInfo).toBeNull();
    expect(state.error).toBe('Plans are temporarily unavailable');
    expect(state.error).not.toContain('Native module configuration failed');
    expect(warnSpy).toHaveBeenCalledWith(
      '[RevenueCat] customer_info failed:',
      expect.objectContaining({
        code: 'NETWORK_ERROR',
        message: 'Subscriber lookup timed out',
        platform: 'android',
        readableErrorCode: 'NETWORK_ERROR',
      })
    );
    expect(mockCaptureAdminException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'revenuecat',
        platform: 'android',
        revenuecat_code: 'NETWORK_ERROR',
        revenuecat_readable_code: 'NETWORK_ERROR',
        stage: 'customer_info',
      })
    );
    warnSpy.mockRestore();
  });

  it('preserves existing Pro entitlement when getCustomerInfo fails during reload while offerings succeed', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const activeInfo = {
      entitlements: {
        active: { 'Baci - Ecommerce Website Builder Pro': {} },
      },
    };
    const pricedOffering = {
      availablePackages: [
        {
          identifier: '$rc_monthly',
          packageType: 'MONTHLY',
          product: {
            identifier: 'baci_pro_monthly',
            priceString: '₦5,000',
          },
        },
      ],
      identifier: 'default',
    };
    mockPurchases.getCustomerInfo
      .mockResolvedValueOnce(activeInfo)
      .mockRejectedValueOnce(new Error('Customer info sync failed'));
    mockPurchases.getOfferings
      .mockResolvedValueOnce({ current: null })
      .mockResolvedValueOnce({ current: pricedOffering });
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');

    await useRevenueCatStore.getState().initialize();
    expect(useRevenueCatStore.getState().isPro).toBe(true);
    expect(useRevenueCatStore.getState().customerInfo).toEqual(activeInfo);

    await useRevenueCatStore.getState().reload();

    const state = useRevenueCatStore.getState();
    expect(state.isPro).toBe(true);
    expect(state.customerInfo).toEqual(activeInfo);
    expect(state.currentOffering).toEqual(pricedOffering);
    expect(state.error).toBe('Plans are temporarily unavailable');
    expect(warnSpy).toHaveBeenCalledWith(
      '[RevenueCat] customer_info failed:',
      expect.objectContaining({
        message: 'Customer info sync failed',
        platform: 'android',
      })
    );
    expect(mockCaptureAdminException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'revenuecat',
        platform: 'android',
        stage: 'customer_info',
      })
    );
    warnSpy.mockRestore();
  });

  it('returns structured success and error results from restorePurchases', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockPurchases.getCustomerInfo.mockResolvedValue({
      entitlements: { active: {} },
    });
    mockPurchases.getOfferings.mockResolvedValue({ current: null });
    mockPurchases.addCustomerInfoUpdateListener.mockReturnValue(vi.fn());
    mockPurchases.restorePurchases
      .mockResolvedValueOnce({
        entitlements: {
          active: { 'Baci - Ecommerce Website Builder Pro': {} },
        },
      })
      .mockResolvedValueOnce({ entitlements: { active: {} } })
      .mockRejectedValueOnce(
        Object.assign(new Error('Store lookup timed out'), {
          code: 'NETWORK_ERROR',
          readableErrorCode: 'NETWORK_ERROR',
        })
      );
    mockNativeRuntime({ isDevice: true });

    const { useRevenueCatStore } = await import('@/stores/revenueCatStore');
    await useRevenueCatStore.getState().initialize();

    await expect(
      useRevenueCatStore.getState().restorePurchases()
    ).resolves.toEqual({ isPro: true, status: 'success' });
    expect(useRevenueCatStore.getState().isPro).toBe(true);

    await expect(
      useRevenueCatStore.getState().restorePurchases()
    ).resolves.toEqual({ isPro: false, status: 'success' });
    expect(useRevenueCatStore.getState().isPro).toBe(false);

    await expect(
      useRevenueCatStore.getState().restorePurchases()
    ).resolves.toEqual({
      error: 'Store lookup timed out',
      status: 'error',
    });
    expect(useRevenueCatStore.getState().error).toBe('Store lookup timed out');
    expect(useRevenueCatStore.getState().isLoading).toBe(false);
    expect(mockCaptureAdminException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        feature: 'revenuecat',
        platform: 'android',
        revenuecat_code: 'NETWORK_ERROR',
        revenuecat_readable_code: 'NETWORK_ERROR',
        stage: 'restore',
      })
    );
    warnSpy.mockRestore();
  });
});
