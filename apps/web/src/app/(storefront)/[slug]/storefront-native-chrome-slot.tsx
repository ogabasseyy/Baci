'use client';

import type React from 'react';
import { useContext } from 'react';
import { StorefrontNativeChromeVisibilityContext } from './storefront-native-chrome-visibility-context';

/** Renders native storefront chrome only when the active route is not owned by Experience. */
export function StorefrontNativeChromeSlot({
  children,
}: {
  children: React.ReactNode;
}) {
  const visible = useContext(StorefrontNativeChromeVisibilityContext);
  return visible ? children : null;
}
