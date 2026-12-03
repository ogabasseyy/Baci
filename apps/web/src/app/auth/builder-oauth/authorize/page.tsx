import { Suspense } from 'react';
import {
  BuilderOAuthConsent,
  type BuilderOAuthConsentProps,
} from './builder-oauth-consent';

export const metadata = {
  title: 'Connect Baci Storefront Builder',
  robots: { index: false, follow: false },
  // Preserve Origin on native same-origin form POSTs while suppressing the
  // referrer when a callback navigates to the broker.
  referrer: 'same-origin',
} as const;

export default function BuilderOAuthAuthorization(
  props: BuilderOAuthConsentProps
) {
  return (
    <Suspense fallback={null}>
      <BuilderOAuthConsent {...props} />
    </Suspense>
  );
}
