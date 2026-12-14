'use client';

import { createContext, useContext } from 'react';

/** A separate support conversation, only started at the shopper's request. */
export const DirectChatSupport = createContext<boolean | 'contact'>(false);
export function useDirectChatSupport() {
  return useContext(DirectChatSupport);
}
