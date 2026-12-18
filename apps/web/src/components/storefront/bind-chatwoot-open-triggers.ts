import { CHATWOOT_OPEN_EVENT } from './request-chatwoot-open';

export const CHATWOOT_OPEN_TRIGGER_SELECTOR = '[data-chatwoot-open]';

function isDocumentPrerendering(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document as Document & { prerendering?: boolean }).prerendering === true
  );
}

/**
 * Listens for explicit open-chat requests (`baci:chatwoot-open` /
 * `requestChatwootOpen()` or capture-phase clicks on `[data-chatwoot-open]`
 * triggers).
 */
export function bindChatwootOpenTriggers(onOpen: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  const handleOpenEvent = () => {
    if (isDocumentPrerendering()) return;
    onOpen();
  };

  const handleDocumentClick = (event: Event) => {
    if (isDocumentPrerendering()) return;
    if (
      event.target instanceof Element &&
      event.target.closest(CHATWOOT_OPEN_TRIGGER_SELECTOR)
    ) {
      onOpen();
    }
  };

  window.addEventListener(CHATWOOT_OPEN_EVENT, handleOpenEvent);
  document.addEventListener('click', handleDocumentClick, { capture: true });

  return () => {
    window.removeEventListener(CHATWOOT_OPEN_EVENT, handleOpenEvent);
    document.removeEventListener('click', handleDocumentClick, {
      capture: true,
    });
  };
}
