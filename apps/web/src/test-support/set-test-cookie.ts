import type { JSDOM } from 'jsdom';

// Vitest exposes the active DOM in its jsdom environment.
declare const jsdom: JSDOM;

/** Seed the browser cookie jar with the same origin and visibility as the page. */
export function setTestCookie(cookie: string) {
  jsdom.cookieJar.setCookieSync(cookie, document.URL, { http: false });
}
