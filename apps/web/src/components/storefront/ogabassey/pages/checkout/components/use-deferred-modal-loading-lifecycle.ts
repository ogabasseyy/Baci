'use client';

import { useContext, useEffect, useRef } from 'react';
import { ModalOpenerFocusContext } from './modal-opener-focus-context';

/** Manages opener capture, dismissal scheduling, and focus restoration for loading fallbacks. */
export function useDeferredModalLoadingLifecycle(onDismiss?: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const sharedOpenerRef = useContext(ModalOpenerFocusContext);
  const capturedOpenerRef = useRef(false);
  const dismissRequestedRef = useRef(false);
  const dismissResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!capturedOpenerRef.current) {
      capturedOpenerRef.current = true;
      const active = document.activeElement;
      if (
        !sharedOpenerRef?.current?.isConnected &&
        active instanceof HTMLElement &&
        active !== document.body
      ) {
        previousFocusRef.current = active;
        if (sharedOpenerRef) {
          sharedOpenerRef.current = active;
        }
      }
    }
    (cancelButtonRef.current ?? dialogRef.current)?.focus();
    return () => {
      if (dismissResetTimerRef.current !== null) {
        window.clearTimeout(dismissResetTimerRef.current);
        dismissResetTimerRef.current = null;
      }
      const opener = sharedOpenerRef?.current?.isConnected
        ? sharedOpenerRef.current
        : previousFocusRef.current;
      if (dismissRequestedRef.current && opener?.isConnected) {
        opener.focus();
      }
    };
  }, [sharedOpenerRef]);

  const handleDismiss = onDismiss
    ? () => {
        dismissRequestedRef.current = true;
        if (dismissResetTimerRef.current !== null) {
          window.clearTimeout(dismissResetTimerRef.current);
        }
        dismissResetTimerRef.current = window.setTimeout(() => {
          dismissResetTimerRef.current = null;
          dismissRequestedRef.current = false;
        }, 0);
        onDismiss();
      }
    : undefined;

  return { cancelButtonRef, dialogRef, handleDismiss };
}
