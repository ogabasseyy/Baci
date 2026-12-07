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
      candidatePackages: [
        'com.android.chrome',
        'com.loan.cash.credit.easemoni.nigeria',
      ],
      hasSupportingBrowser: true,
    });
  });

  it('includes browserPackages-only browsers after preferred, default, and service packages', () => {
    expect(
      selectCustomTabsBrowser({
        browserPackages: ['org.mozilla.firefox'],
        servicePackages: [],
        preferredBrowserPackage: undefined,
        defaultBrowserPackage: undefined,
      })
    ).toEqual({
      browserPackage: 'org.mozilla.firefox',
      candidatePackages: ['org.mozilla.firefox'],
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
  });
});
