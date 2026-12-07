import { describe, expect, it } from '@jest/globals';
import {
  isBrowserLaunchFailure,
  selectCustomTabsBrowser,
} from './android-custom-tabs';

describe('android-custom-tabs', () => {
  it('prefers preferredBrowserPackage, then defaultBrowserPackage, then servicePackages', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: ['com.android.chrome', 'com.sec.android.app.sbrowser'],
        servicePackages: ['com.sec.android.app.sbrowser'],
        preferredBrowserPackage: 'com.android.chrome',
        defaultBrowserPackage: 'com.sec.android.app.sbrowser',
      })
    ).toEqual({
      browserPackage: 'com.android.chrome',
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
      hasSupportingBrowser: true,
    });
  });

  it('leaves browserPackage undefined while keeping hasSupportingBrowser true when browserPackages has no verified candidate', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: ['com.loan.cash.credit.easemoni.nigeria'],
        servicePackages: [],
        preferredBrowserPackage: undefined,
        defaultBrowserPackage: undefined,
      })
    ).toEqual({
      browserPackage: undefined,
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
  });
});
