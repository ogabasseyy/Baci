import type { ServerResponse } from 'node:http';
import { renderConsentPage } from './consent-page.ts';
import type { ConsentState } from './linking.ts';

export function writeConsentPage(
  res: ServerResponse,
  state: ConsentState,
  action: string,
  redirectUri: unknown
) {
  const callback =
    typeof redirectUri === 'string' ? new URL(redirectUri) : null;
  if (callback?.protocol === 'https:') {
    // Chrome applies form-action to redirects from the same-origin approval POST.
    // The provider has already validated the exact registered redirect URI.
    res.setHeader(
      'content-security-policy',
      `default-src 'none'; form-action 'self' ${callback.origin}; frame-ancestors 'none'; base-uri 'none'`
    );
  }
  // Preserve the POST Origin while keeping the interaction path out of Referer.
  res.setHeader('referrer-policy', 'strict-origin');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(renderConsentPage(state, action));
}
