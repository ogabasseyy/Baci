'use client';

import { type ComponentProps, lazy } from 'react';

// Keep the layout's cart, chat and merchant providers out of Next's eager
// script list. React renders the complete shell on the server and requests
// this module as hydration starts. Never wait for an image or user gesture.
const Runtime = lazy(async () => {
  const { StorefrontClientShell } = await import('./storefront-client-shell');
  return { default: StorefrontClientShell };
});

export function StorefrontClientShell(props: ComponentProps<typeof Runtime>) {
  return <Runtime {...props} />;
}
