import { describe, expect, it } from '@jest/globals';
import {
  isBrowserLaunchFailure,
  selectCustomTabsBrowser,
} from './android-custom-tabs';

describe('android-custom-tabs', () => {
  it('orders deduplicated verified candidates: preferred, default, then servicePackages', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: ['com.android.chrome', 'com.sec.android.app.sbrowser'],
        servicePackages: ['com.sec.android.app.sbrowser', 'com.android.chrome'],
        preferredBrowserPackage: 'com.android.chrome',
        defaultBrowserPackage: 'com.sec.android.app.sbrowser',
      })
    ).toEqual({
      browserPackage: 'com.android.chrome',
      candidatePackages: ['com.android.chrome', 'com.sec.android.app.sbrowser'],
      hasSupportingBrowser: true,
    });

    expect(
      selectCustomTabsBrowser({
        browserPackages: [
          'com.loan.cash.credit.easemoni.nigeria',
          'com.android.chrome',
        ],
        servicePackages: ['com.android.chrome'],
        preferredBrowserPackage: undefined,
        defaultBrowserPackage: undefined,
      })
    ).toEqual({
      browserPackage: 'com.android.chrome',
      candidatePackages: ['com.android.chrome'],
      hasSupportingBrowser: true,
    });
  });

  it('does not pin browserPackages-only resolvers that do not advertise Custom Tabs support', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: ['com.loan.cash.credit.easemoni.nigeria'],
        servicePackages: [],
        preferredBrowserPackage: undefined,
        defaultBrowserPackage: undefined,
      })
    ).toEqual({
      browserPackage: undefined,
      candidatePackages: [],
      hasSupportingBrowser: true,
    });
  });

  it('reports no supporting browser when browserPackages is empty', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: [],
        servicePackages: [],
        preferredBrowserPackage: undefined,
        defaultBrowserPackage: undefined,
      })
    ).toEqual({
      browserPackage: undefined,
      candidatePackages: [],
      hasSupportingBrowser: false,
    });
  });

  it('recognizes Android browser launch and permission errors', () => {
    expect(
      isBrowserLaunchFailure(
        new Error(
          'java.lang.SecurityException: Permission Denial: starting Intent not exported'
        )
      )
    ).toBe(true);
    expect(
      isBrowserLaunchFailure(new Error('No matching browser activity found'))
    ).toBe(true);
    expect(isBrowserLaunchFailure(new Error('Unexpected bridge error'))).toBe(
      false
    );
    expect(
      isBrowserLaunchFailure(new Error('Custom Tabs session already locked'))
    ).toBe(false);
  });
});
