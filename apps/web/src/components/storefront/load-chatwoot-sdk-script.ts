import { chatwootSdkUrl } from './chatwoot-sdk-url';

export const CHATWOOT_SCRIPT_ID = 'baci-chatwoot-sdk';
const noop = () => undefined;

function ensureScriptBookkeeping(script: HTMLScriptElement) {
  if (script.dataset.baciTracked === 'true') {
    return;
  }
  script.dataset.baciTracked = 'true';
  script.addEventListener(
    'load',
    () => {
      script.dataset.baciLoaded = 'true';
    },
    { once: true }
  );
  script.addEventListener(
    'error',
    () => {
      script.dataset.baciErrored = 'true';
      if (script.isConnected) {
        script.remove();
      }
    },
    { once: true }
  );
}

/**
 * Loads or attaches to the singleton Chatwoot SDK script element while
 * preserving load/error state across lifecycle cleanup.
 */
export function loadChatwootSdkScript({
  platformOrigin,
  hasSdk,
  hasRunStarted,
  onLoad,
  onError,
}: {
  platformOrigin: string;
  hasSdk: () => boolean;
  hasRunStarted: () => boolean;
  onLoad: () => void;
  onError: () => void;
}): () => void {
  const existingScript = document.getElementById(
    CHATWOOT_SCRIPT_ID
  ) as HTMLScriptElement | null;

  if (existingScript) {
    ensureScriptBookkeeping(existingScript);
    if (existingScript.dataset.baciErrored === 'true') {
      onError();
      return noop;
    }
    if (hasSdk()) {
      onLoad();
      return noop;
    }
    if (existingScript.dataset.baciLoaded === 'true' && !hasRunStarted()) {
      onError();
      return noop;
    }
    existingScript.addEventListener('load', onLoad, { once: true });
    existingScript.addEventListener('error', onError, { once: true });
    return () => {
      existingScript.removeEventListener('load', onLoad);
      existingScript.removeEventListener('error', onError);
    };
  }

  const script = document.createElement('script');
  script.id = CHATWOOT_SCRIPT_ID;
  script.src = chatwootSdkUrl(platformOrigin);
  script.async = true;
  script.defer = true;
  ensureScriptBookkeeping(script);
  script.addEventListener('load', onLoad, { once: true });
  script.addEventListener('error', onError, { once: true });
  document.head.appendChild(script);
  return () => {
    script.removeEventListener('load', onLoad);
    script.removeEventListener('error', onError);
  };
}
