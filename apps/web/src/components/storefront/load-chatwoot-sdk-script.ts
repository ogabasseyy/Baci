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

function watchScript(
  script: HTMLScriptElement,
  onLoad: () => void,
  onError: () => void
) {
  const timeout = window.setTimeout(() => {
    detach();
    script.remove();
    onError();
  }, 5_000);

  function detach() {
    window.clearTimeout(timeout);
    script.removeEventListener('load', loaded);
    script.removeEventListener('error', failed);
  }

  function loaded() {
    detach();
    onLoad();
  }

  function failed() {
    detach();
    onError();
  }

  script.addEventListener('load', loaded);
  script.addEventListener('error', failed);
  return detach;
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
    return watchScript(existingScript, onLoad, onError);
  }

  const script = document.createElement('script');
  script.id = CHATWOOT_SCRIPT_ID;
  script.src = chatwootSdkUrl(platformOrigin);
  script.async = true;
  script.defer = true;
  ensureScriptBookkeeping(script);
  const detach = watchScript(script, onLoad, onError);
  document.head.appendChild(script);
  return detach;
}
