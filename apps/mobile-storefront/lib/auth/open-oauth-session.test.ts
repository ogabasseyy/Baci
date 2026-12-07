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
      url: 'ogabassey://auth?code=oauth-code',
    }),
    ...overrides,
  };
}

describe('openOAuthSession', () => {
  it('uses a PackageManager-supported browser without BrowserProxyActivity on Android', async () => {
    const webBrowser = browserModule();

    const result = await openOAuthSession({
      platform: 'android',
      redirectUrl: 'ogabassey://auth',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });

    expect(result).toEqual({
      type: 'success',
      url: 'ogabassey://auth?code=oauth-code',
    });
    expect(webBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/oauth',
      'ogabassey://auth',
      {
        browserPackage: 'browser.preferred',
        createTask: false,
        showInRecents: false,
        useProxyActivity: false,
      }
    );
  });

  it('retries secondary verified Custom Tabs candidates on Android SecurityException before falling back to Linking', async () => {
    const openAuthSessionAsync = jest
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'java.lang.SecurityException: Permission Denial: starting Intent not exported'
        )
      )
      .mockResolvedValueOnce({
        type: 'success',
        url: 'ogabassey://auth?code=oauth-code',
      });
    const openURL = jest.fn();
    const webBrowser = browserModule({
      getCustomTabsSupportingBrowsersAsync: jest.fn().mockResolvedValue({
        browserPackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
        defaultBrowserPackage: 'com.sec.android.app.sbrowser',
        preferredBrowserPackage: 'com.sec.android.app.sbrowser',
        servicePackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
      }),
      openAuthSessionAsync,
    });

    const result = await openOAuthSession({
      linking: {
        addEventListener: jest.fn(() => ({ remove: jest.fn() })),
        openURL,
      },
      platform: 'android',
      redirectUrl: 'ogabassey://auth',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });

    expect(result).toEqual({
      type: 'success',
      url: 'ogabassey://auth?code=oauth-code',
    });
    expect(openAuthSessionAsync).toHaveBeenNthCalledWith(
      1,
      'https://accounts.google.com/oauth',
      'ogabassey://auth',
      {
        browserPackage: 'com.sec.android.app.sbrowser',
        createTask: false,
        showInRecents: false,
        useProxyActivity: false,
      }
    );
    expect(openAuthSessionAsync).toHaveBeenNthCalledWith(
      2,
      'https://accounts.google.com/oauth',
      'ogabassey://auth',
      {
        browserPackage: 'com.android.chrome',
        createTask: false,
        showInRecents: false,
        useProxyActivity: false,
      }
    );
    expect(openURL).not.toHaveBeenCalled();
  });

  it('preserves the existing browser behavior on non-Android platforms', async () => {
    const webBrowser = browserModule();

    await openOAuthSession({
      platform: 'ios',
      redirectUrl: 'ogabassey://auth',
      url: 'https://accounts.google.com/oauth',
      webBrowser,
    });

    expect(
      webBrowser.getCustomTabsSupportingBrowsersAsync
    ).not.toHaveBeenCalled();
    expect(webBrowser.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://accounts.google.com/oauth',
      'ogabassey://auth',
      { showInRecents: true }
    );
  });
});
