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

  return {
    webBrowser: {
      openBrowserAsync,
      getCustomTabsSupportingBrowsersAsync,
    },
  };
}

describe('openInAppBrowser', () => {
  it('passes through directly to openBrowserAsync on iOS', async () => {
    const { webBrowser } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'ios',
      webBrowser,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL);
    expect(
      webBrowser.getCustomTabsSupportingBrowsersAsync
    ).not.toHaveBeenCalled();
  });

  it('forwards explicit options on iOS', async () => {
    const { webBrowser } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    await openInAppBrowser(
      URL,
      { showInRecents: true },
      { platform: 'ios', webBrowser }
    );

    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      showInRecents: true,
    });
  });

  it('bypasses BrowserProxyActivity and pins preferred Custom Tabs package on Android', async () => {
    const { webBrowser } = createMocks({
      browserPackages: ['com.android.chrome', 'com.sec.android.app.sbrowser'],
      servicePackages: ['com.android.chrome'],
      preferredBrowserPackage: 'com.android.chrome',
      defaultBrowserPackage: 'com.sec.android.app.sbrowser',
    });
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      createTask: true,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
  });

  it('preserves caller showInRecents intent on Android while still bypassing BrowserProxyActivity', async () => {
    const { webBrowser } = createMocks();
    webBrowser.openBrowserAsync.mockResolvedValueOnce(OPENED);

    await openInAppBrowser(
      URL,
      { showInRecents: true },
      { platform: 'android', webBrowser }
    );

    expect(webBrowser.openBrowserAsync).toHaveBeenCalledWith(URL, {
      createTask: true,
      showInRecents: true,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
  });

  it('recovers across secondary verified Custom Tabs candidates on Android SecurityException', async () => {
    const { webBrowser } = createMocks({
      browserPackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
      servicePackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
      preferredBrowserPackage: 'com.sec.android.app.sbrowser',
      defaultBrowserPackage: 'com.sec.android.app.sbrowser',
    });
    webBrowser.openBrowserAsync
      .mockRejectedValueOnce(
        new Error(
          'java.lang.SecurityException: Permission Denial: starting Intent not exported'
        )
      )
      .mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenNthCalledWith(1, URL, {
      createTask: true,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.sec.android.app.sbrowser',
    });
    expect(webBrowser.openBrowserAsync).toHaveBeenNthCalledWith(2, URL, {
      createTask: true,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.android.chrome',
    });
  });

  it('recovers to a browserPackages-only browser when preferred package throws SecurityException', async () => {
    const { webBrowser } = createMocks({
      browserPackages: ['com.broken.browser', 'org.mozilla.firefox'],
      servicePackages: [],
      preferredBrowserPackage: 'com.broken.browser',
      defaultBrowserPackage: undefined,
    });
    webBrowser.openBrowserAsync
      .mockRejectedValueOnce(
        new Error(
          'java.lang.SecurityException: Permission Denial: starting Intent not exported'
        )
      )
      .mockResolvedValueOnce(OPENED);

    const result = await openInAppBrowser(URL, undefined, {
      platform: 'android',
      webBrowser,
    });

    expect(result).toEqual(OPENED);
    expect(webBrowser.openBrowserAsync).toHaveBeenNthCalledWith(1, URL, {
      createTask: true,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'com.broken.browser',
    });
    expect(webBrowser.openBrowserAsync).toHaveBeenNthCalledWith(2, URL, {
      createTask: true,
      showInRecents: false,
      useProxyActivity: false,
      browserPackage: 'org.mozilla.firefox',
    });
  });

  it('fails closed on Android when no Custom Tabs browser is available or discovery fails', async () => {
    const openBrowserAsync = jest.fn<InAppBrowserModule['openBrowserAsync']>();

    await expect(
      openInAppBrowser(URL, undefined, {
        platform: 'android',
        webBrowser: { openBrowserAsync },
      })
    ).rejects.toThrow('No Android Custom Tabs browser found');

    await expect(
      openInAppBrowser(URL, undefined, {
        platform: 'android',
        webBrowser: {
          openBrowserAsync,
          getCustomTabsSupportingBrowsersAsync: jest.fn(async () => ({
            browserPackages: [],
            servicePackages: [],
            preferredBrowserPackage: undefined,
            defaultBrowserPackage: undefined,
          })),
        },
      })
    ).rejects.toThrow('No Android Custom Tabs browser found');

    await expect(
      openInAppBrowser(URL, undefined, {
        platform: 'android',
        webBrowser: {
          openBrowserAsync,
          getCustomTabsSupportingBrowsersAsync: jest.fn(async () => {
            throw new Error('PackageManager unavailable');
          }),
        },
      })
    ).rejects.toThrow('No Android Custom Tabs browser found');

    expect(openBrowserAsync).not.toHaveBeenCalled();
  });

  it('surfaces Android SecurityException when all Custom Tabs candidates fail', async () => {
    const { webBrowser } = createMocks();
    webBrowser.openBrowserAsync.mockRejectedValueOnce(
      new Error(
        'java.lang.SecurityException: Permission Denial: starting Intent { act=android.intent.action.VIEW } not exported'
      )
    );

    await expect(
      openInAppBrowser(URL, undefined, {
        platform: 'android',
        webBrowser,
      })
    ).rejects.toThrow('SecurityException');
  });
});
