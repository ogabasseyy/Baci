import { createContext, type RefObject } from 'react';

/** Shares the preserved checkout opener element ref across loading, error recovery, and resolved modal states. */
export const ModalOpenerFocusContext =
  createContext<RefObject<HTMLElement | null> | null>(null);
