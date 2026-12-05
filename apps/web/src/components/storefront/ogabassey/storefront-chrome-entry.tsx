'use client';

import { type ComponentProps, lazy } from 'react';

// The server still renders the navigation and semantic footer. The browser
// only imports the Ogabassey controls when this template actually renders.
const Runtime = lazy(async () => {
  const { OgabasseyLayoutChrome } = await import('./storefront-layout-chrome');
  return { default: OgabasseyLayoutChrome };
});

export function OgabasseyLayoutChrome(props: ComponentProps<typeof Runtime>) {
  return <Runtime {...props} />;
}
