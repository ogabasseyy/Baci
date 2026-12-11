'use client';

import { lazy } from 'react';

// Keep the optional experience runtime out of the native storefront's entry chunks.
export const DeferredExperienceShell = lazy(() =>
  import('./ExperienceShell').then(({ ExperienceShell }) => ({
    default: ExperienceShell,
  }))
);
