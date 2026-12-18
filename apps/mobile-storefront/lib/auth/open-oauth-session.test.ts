import {
  type OAuthBrowserModule,
  openOAuthSession,
} from './open-oauth-session';

function browserModule(
  overrides: Partial<OAuthBrowserModule> = {}
): OAuthBrowserModule {
  return {
    getCustomTabsSupportingBrowsersAsync: jest.fn().mockResolvedValue({
      browserPackages: ['browser.preferred'],
      defaultBrowserPackage: 'browser.preferred',
      preferredBrowserPackage: 'browser.preferred',
      servicePackages: ['browser.preferred'],
    }),
    openAuthSessionAsync: jest.fn().mockResolvedValue({
      type: 'success',
      url: 'ogabassey://auth/callback?code=oauth-code',
    }),
    openBrowserAsync: jest.fn().mockResolvedValue({
      type: 'opened',
    }),
    ...overrides,
  };
}

function androidAdapters({
  currentState = 'background',
}: {
  currentState?: 'active' | 'background' | null;
} = {}) {
  let onUrl: ((event: { url: string }) => void) | undefined;
  let onAppState: ((state: string) => void) | undefined;
  let resolveListenersReady: (() => void) | undefined;
  const listenersReady = new Promise<void>((resolve) => {
    resolveListenersReady = resolve;
  });
  const removeUrl = jest.fn();
  const removeAppState = jest.fn();
  const openURL = jest.fn().mockResolvedValue(undefined);
  const linking = {
    addEventListener: jest.fn(
      (_event: 'url', listener: (event: { url: string }) => void) => {
        onUrl = listener;
        resolveListenersReady?.();
        return { remove: removeUrl };
      }
    ),
    openURL,
  };
  const appState = {
    currentState,
    addEventListener: jest.fn(
      (_event: 'change', listener: (state: string) => void) => {
        onAppState = listener;
        return { remove: removeAppState };
      }
    ),
  };
  return {
    appState,
    emitAppState: (state: string) => onAppState?.(state),
    emitUrl: (url: string) => onUrl?.({ url }),
    linking,
    listenersReady,
    openURL,
    removeAppState,
    removeUrl,
  };
}

describe('openOAuthSession', () => {
  it('launches Android Custom Tabs in a dedicated task without BrowserProxyActivity and waits for redirect with grace period', async () => {
    const adapters = androidAdapters();
    const webBrowser = browserModule();
    const onLaunchMetadata = jest.fn();

    const resultPromise = openOAuthSession({
      appState: adapters.appState,
      linking: adapters.linking,
      onLaunchMetadata,
      platform: 'android',
      redirectUrl: 'ogabassey://auth/callback',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });
    await adapters.listenersReady;
    await Promise.resolve();
    // Simulate AppState returning active BEFORE Linking delivers the redirect
    // (the Android onResume-before-onNewIntent race that broke expo-web-browser).
    adapters.emitAppState('active');
    adapters.emitUrl('ogabassey://auth/callback/?code=oauth-code');

    await expect(resultPromise).resolves.toEqual({
      type: 'success',
      url: 'ogabassey://auth/callback/?code=oauth-code',
    });
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/oauth',
      {
        browserPackage: 'browser.preferred',
        createTask: true,
        showInRecents: true,
        useProxyActivity: false,
      }
    );
    expect(webBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
    expect(onLaunchMetadata).toHaveBeenCalledWith({
      browserPackage: 'browser.preferred',
      candidateCount: 1,
      launchMode: 'custom_tabs',
    });
  });

  it('prefers Chrome over Transsion HiOS Phoenix Browser for Google OAuth on Tecno devices', async () => {
    const adapters = androidAdapters();
    const onLaunchMetadata = jest.fn();
    const webBrowser = browserModule({
      getCustomTabsSupportingBrowsersAsync: jest.fn().mockResolvedValue({
        browserPackages: ['com.transsion.phoenix', 'com.android.chrome'],
        defaultBrowserPackage: 'com.transsion.phoenix',
        preferredBrowserPackage: 'com.transsion.phoenix',
        servicePackages: ['com.transsion.phoenix', 'com.android.chrome'],
      }),
    });

    const resultPromise = openOAuthSession({
      appState: adapters.appState,
      linking: adapters.linking,
      onLaunchMetadata,
      platform: 'android',
      redirectUrl: 'ogabassey://auth/callback',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });
    await adapters.listenersReady;
    await Promise.resolve();
    adapters.emitUrl('ogabassey://auth/callback?code=tecno-code');

    await expect(resultPromise).resolves.toEqual({
      type: 'success',
      url: 'ogabassey://auth/callback?code=tecno-code',
    });
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/oauth',
      {
        browserPackage: 'com.android.chrome',
        createTask: true,
        showInRecents: true,
        useProxyActivity: false,
      }
    );
    expect(onLaunchMetadata).toHaveBeenCalledWith({
      browserPackage: 'com.android.chrome',
      candidateCount: 2,
      launchMode: 'custom_tabs',
    });
  });

  it('keeps the Android Custom Tabs session alive if user switches back to background during the grace window', async () => {
    jest.useFakeTimers();
    try {
      const adapters = androidAdapters();
      const webBrowser = browserModule();

      const resultPromise = openOAuthSession({
        appState: adapters.appState,
        linking: adapters.linking,
        platform: 'android',
        redirectUrl: 'ogabassey://auth/callback',
        url: 'https://accounts.google.com/oauth',
        webBrowser,
      });
      await adapters.listenersReady;
      await Promise.resolve();
      adapters.emitAppState('active');
      jest.advanceTimersByTime(500);
      adapters.emitAppState('background');
      jest.advanceTimersByTime(2_000);
      adapters.emitUrl('ogabassey://auth/callback?code=after-2fa');

      await expect(resultPromise).resolves.toEqual({
        type: 'success',
        url: 'ogabassey://auth/callback?code=after-2fa',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries secondary verified Custom Tabs candidates on Android SecurityException before falling back to Linking', async () => {
    const adapters = androidAdapters();
    const openBrowserAsync = jest
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'java.lang.SecurityException: Permission Denial: starting Intent not exported'
        )
      )
      .mockResolvedValueOnce({ type: 'opened' });
    const webBrowser = browserModule({
      getCustomTabsSupportingBrowsersAsync: jest.fn().mockResolvedValue({
        browserPackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
        defaultBrowserPackage: 'com.sec.android.app.sbrowser',
        preferredBrowserPackage: 'com.sec.android.app.sbrowser',
        servicePackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
      }),
      openBrowserAsync,
    });

    const resultPromise = openOAuthSession({
      appState: adapters.appState,
      linking: adapters.linking,
      platform: 'android',
      redirectUrl: 'ogabassey://auth/callback',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    adapters.emitUrl('ogabassey://auth/callback?code=oauth-code');

    await expect(resultPromise).resolves.toEqual({
      type: 'success',
      url: 'ogabassey://auth/callback?code=oauth-code',
    });
    expect(openBrowserAsync).toHaveBeenNthCalledWith(
      1,
      'https://accounts.google.com/oauth',
      {
        browserPackage: 'com.sec.android.app.sbrowser',
        createTask: true,
        showInRecents: true,
        useProxyActivity: false,
      }
    );
    expect(openBrowserAsync).toHaveBeenNthCalledWith(
      2,
      'https://accounts.google.com/oauth',
      {
        browserPackage: 'com.android.chrome',
        createTask: true,
        showInRecents: true,
        useProxyActivity: false,
      }
    );
    expect(adapters.openURL).not.toHaveBeenCalled();
  });

  it('preserves the existing browser behavior on non-Android platforms', async () => {
    const webBrowser = browserModule();

    await openOAuthSession({
      platform: 'ios',
      redirectUrl: 'ogabassey://auth/callback',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });

    expect(
      webBrowser.getCustomTabsSupportingBrowsersAsync
    ).not.toHaveBeenCalled();
    expect(webBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/oauth',
      'ogabassey://auth/callback',
      { showInRecents: true }
    );
  });
});
