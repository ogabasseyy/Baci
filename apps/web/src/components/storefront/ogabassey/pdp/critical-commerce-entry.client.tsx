'use client';

import { type ComponentProps, lazy } from 'react';

export { OgabasseyPdpCriticalCommerceConditionFact } from './critical-commerce-condition.client';
export { OgabasseyPdpCriticalQuerySync } from './critical-commerce-query-sync.client';

// Keep the server-rendered price, selectors and actions together. React starts
// this import at hydration, without waiting for idle, scroll or a first click.
// The image and query synchronizer only need the lightweight context module.
function loadCommerce() {
  return import('./critical-commerce.client');
}

const Provider = lazy(async () => ({
  default: (await loadCommerce()).OgabasseyPdpCriticalCommerceProvider,
}));

const Summary = lazy(async () => ({
  default: (await loadCommerce()).OgabasseyPdpCriticalCommerceSummary,
}));

const Controls = lazy(async () => ({
  default: (await loadCommerce()).OgabasseyPdpCriticalCommerceControls,
}));

// Client references in the server payload must resolve to components,
// not another React.lazy object. Keep the lazy values private.
export function OgabasseyPdpCriticalCommerceProvider(
  props: ComponentProps<typeof Provider>
) {
  return <Provider {...props} />;
}

export function OgabasseyPdpCriticalCommerceSummary(
  props: ComponentProps<typeof Summary>
) {
  return <Summary {...props} />;
}

export function OgabasseyPdpCriticalCommerceControls(
  props: ComponentProps<typeof Controls>
) {
  return <Controls {...props} />;
}
