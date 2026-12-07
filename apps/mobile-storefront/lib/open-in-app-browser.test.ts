import { describe, expect, it, jest } from '@jest/globals';
import type {
  WebBrowserCustomTabsResults,
  WebBrowserResult,
  WebBrowserResultType,
} from 'expo-web-browser';
import {
  type InAppBrowserModule,
  openInAppBrowser,
} from './open-in-app-browser';

const URL = 'https://master.d3tqby5vvss839.amplifyapp.com/checkout';
const OPENED: WebBrowserResult = { type: 'opened' as WebBrowserResultType };

function createMocks(browsers?: Partial<WebBrowserCustomTabsResults>) {
  const openBrowserAsync = jest.fn<InAppBrowserModule['openBrowserAsync']>();
  const getCustomTabsSupportingBrowsersAsync = jest.fn<
    () => Promise<WebBrowserCustomTabsResults>
  >(async () => ({
    browserPackages: ['com.android.chrome'],
    servicePackages: ['com.android.chrome'],
    preferredBrowserPackage: 'com.android.chrome',
    defaultBrowserPackage: 'com.android.chrome',
    ...browsers,
  }));
  const openURL = jest.fn<(url: string) => Promise<unknown>>(
    async () => undefined
  );

  return {
    webBrowser: {
      openBrowserAsync,
      getCustomTabsSupportingBrowsersAsync,
    },
    linking: { openURL },
  };
}

describe('openInAppBrowser', () => {
  it('passes through directly to openBrowserAsync on iOS', async () => {
    const { webBrowser, linking } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'ios',
      webBrowser,
      linking,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL);
    expect(
      webBrowser.getCustomTabsSupportingBrowsersAsync
    ).not.toHaveBeenCalled();
    expect(linking.openURL).not.toHaveBeenCalled();
  });

  it('forwards explicit options on iOS', async () => {
    const { webBrowser, linking } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    await openInAppBrowser(
      URL,
      { showInRecents: true },
      { platform: 'ios', webBrowser, linking }
    );

    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      showInRecents: true,
    });
  });

  it('bypasses BrowserProxyActivity and pins preferred Custom Tabs package on Android', async () => {
    const { webBrowser, linking } = createMocks({
      browserPackages: ['com.android.chrome', 'com.sec.android.app.sbrowser'],
      servicePackages: ['com.android.chrome'],
      preferredBrowserPackage: 'com.android.chrome',
      defaultBrowserPackage: 'com.sec.android.app.sbrowser',
    });
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
      linking,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      createTask: false,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
    expect(linking.openURL).not.toHaveBeenCalled();
  });

  it('prefers a Custom Tabs service package over unverified activities when no preferred or default browser is set', async () => {
    const { webBrowser, linking } = createMocks({
      browserPackages: [
        'com.loan.cash.credit.easemoni.nigeria',
        'com.android.chrome',
      ],
      servicePackages: ['com.android.chrome'],
      preferredBrowserPackage: undefined,
      defaultBrowserPackage: undefined,
    });
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
      linking,
    });

    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      createTask: false,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
  });

  it('falls back to Linking.openURL on Android SecurityException (unexported activity)', async () => {
    const { webBrowser, linking } = createMocks();
    webBrowser.openBrowserAsync.mockRejectedValueOnce(
      new Error(
        'java.lang.SecurityException: Permission Denial: starting Intent { act=android.intent.action.VIEW } not exported'
      )
    );

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
      linking,
    });

    expect(linking.openURL).toHaveBeenCalledWith(URL);
    expect(result).toEqual(OPENED);
  });

  it('preserves caller showInRecents intent on Android while still bypassing BrowserProxyActivity', async () => {
    const { webBrowser, linking } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    await openInAppBrowser(
      URL,
      { showInRecents: true },
      { platform: 'android', webBrowser, linking }
    );

    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      createTask: true,
      showInRecents: true,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
    expect(linking.openURL).not.toHaveBeenCalled();
  });

  it('falls back to Linking.openURL on Android when browserPackages has no verified Custom Tabs candidate', async () => {
    const { webBrowser, linking } = createMocks({
      browserPackages: ['com.loan.cash.credit.easemoni.nigeria'],
      servicePackages: [],
      preferredBrowserPackage: undefined,
      defaultBrowserPackage: undefined,
    });

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
      linking,
    });

    expect(webBrowser.openBrowserAsync).not.toHaveBeenCalled();
    expect(linking.openURL).toHaveBeenCalledWith(URL);
    expect(result).toEqual(OPENED);
  });

  it('falls back to Linking.openURL when no Custom Tabs browser is available on Android', async () => {
    const { webBrowser, linking } = createMocks({
      browserPackages: [],
      servicePackages: [],
      preferredBrowserPackage: undefined,
      defaultBrowserPackage: undefined,
    });

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
      linking,
    });

    expect(webBrowser.openBrowserAsync).not.toHaveBeenCalled();
    expect(linking.openURL).toHaveBeenCalledWith(URL);
    expect(result).toEqual(OPENED);
  });

  it('rethrows non-launch errors on Android without falling back to Linking', async () => {
    const { webBrowser, linking } = createMocks();
    webBrowser.openBrowserAsync.mockRejectedValueOnce(
      new Error('Unexpected native bridge failure')
    );

    await expect(
      openInAppBrowser(URL, undefined, {
        platform: 'android',
        webBrowser,
        linking,
      })
    ).rejects.toThrow('Unexpected native bridge failure');
    expect(linking.openURL).not.toHaveBeenCalled();
  });
});
