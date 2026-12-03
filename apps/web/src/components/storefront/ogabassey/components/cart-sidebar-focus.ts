import { type KeyboardEvent, useEffect, useRef } from 'react';

const TAB_STOPS =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

export function useCartSidebarFocus(
  isOpen: boolean,
  hasNestedDialog: boolean,
  onClose: () => void
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastDrawerFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => {
      lastDrawerFocus.current = null;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || hasNestedDialog) return;
    const panel = panelRef.current;
    if (!panel) return;
    const frame = requestAnimationFrame(() => {
      if (panel.contains(document.activeElement)) return;
      const last = lastDrawerFocus.current;
      if (last && panel.contains(last)) last.focus();
      if (!panel.contains(document.activeElement)) closeRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, hasNestedDialog]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || hasNestedDialog) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = event.currentTarget;
    const steps = Array.from(
      panel.querySelectorAll<HTMLElement>(TAB_STOPS)
    ).filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(':disabled') &&
        !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
        getComputedStyle(element).visibility !== 'hidden' &&
        getComputedStyle(element).display !== 'none'
    );
    const focused = document.activeElement;
    const edge = event.shiftKey ? steps.at(-1) : steps[0];
    if (
      !steps.some((element) => element === focused) ||
      focused === (event.shiftKey ? steps[0] : steps.at(-1))
    ) {
      event.preventDefault();
      edge?.focus();
    }
  }

  return { closeRef, panelRef, lastDrawerFocus, handleKeyDown };
}
