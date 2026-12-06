'use client';

import { createContext, type ReactNode, useContext } from 'react';

const StorefrontShellAnalyticsContext = createContext(false);

export function StorefrontShellAnalyticsProvider({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <StorefrontShellAnalyticsContext.Provider value={true}>
      {children}
    </StorefrontShellAnalyticsContext.Provider>
  );
}

export function useIsStorefrontShellAnalyticsOwned(): boolean {
  return useContext(StorefrontShellAnalyticsContext);
}
