// Store only opaque history keys and offsets, never storefront URLs or queries.
const STORAGE_KEY = 'ogabassey:document-scroll';
const MAX_ENTRIES = 20;
const RESTORE_WINDOW_MS = 4000;

function readPositions(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? '{}'
    );
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      return saved as Record<string, unknown>;
    }
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return {};
}

function maxScroll() {
  return Math.max(
    0,
    document.documentElement.scrollHeight - window.innerHeight
  );
}

function rememberPosition() {
  const key = window.navigation?.currentEntry?.key;
  if (!key || window.location.hash) return;
  const positions = readPositions();
  delete positions[key];
  const recent = Object.fromEntries(
    Object.entries(positions).slice(1 - MAX_ENTRIES)
  );
  if (window.scrollY > 0) {
    recent[key] = window.scrollY >= maxScroll() - 1 ? 'end' : window.scrollY;
  }
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Leave native history restoration enabled when storage is blocked or full.
  }
}

function restorePosition(key: string) {
  const timing = performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  if (
    window.location.hash ||
    (timing?.type !== 'reload' && timing?.type !== 'back_forward')
  )
    return;
  const saved = readPositions()[key];
  if (
    saved !== 'end' &&
    (typeof saved !== 'number' || !Number.isFinite(saved) || saved <= 0)
  )
    return;

  const controller = new AbortController();
  const { signal } = controller;
  const path = window.location.pathname;
  const page = new URLSearchParams(window.location.search).get('page') || '1';
  // A route replacement can reuse the history key. Allow unrelated query
  // cleanup but never apply this document's offset to another results page.
  const isCurrent = () =>
    window.navigation?.currentEntry?.key === key &&
    !window.location.hash &&
    window.location.pathname === path &&
    (new URLSearchParams(window.location.search).get('page') || '1') === page;
  const outOfReach = (limit: number) =>
    saved === 'end' ? limit === 0 : saved > limit;
  let initialWindowElapsed = false;
  const restore = () => {
    if (signal.aborted) return;
    if (!isCurrent()) return stop();
    const limit = maxScroll();
    const top = saved === 'end' ? limit : Math.min(saved, limit);
    if (Math.abs(window.scrollY - top) > 1) {
      window.scrollTo({ top, behavior: 'instant' });
    }
    if (initialWindowElapsed && !outOfReach(limit)) stop();
  };
  // The browser may have restored against a much shorter streaming shell.
  const observer = new ResizeObserver(restore);
  const stop = () => {
    controller.abort();
    observer.disconnect();
    window.clearTimeout(timeout);
  };
  // After initial layout, keep only unreachable targets alive. A slow stream
  // can still reach the offset on a later resize, without polling or retries.
  const timeout = window.setTimeout(() => {
    initialWindowElapsed = true;
    restore();
  }, RESTORE_WINDOW_MS);
  for (const event of [
    'wheel',
    'touchstart',
    'pointerdown',
    'popstate',
    'hashchange',
  ]) {
    window.addEventListener(event, stop, {
      capture: true,
      passive: true,
      signal,
    });
  }
  // Reload shortcuts can arrive while only a short loading shell is visible.
  window.addEventListener(
    'keydown',
    (event) => {
      if (['F5', 'Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return;
      if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'r')
        return;
      stop();
    },
    { capture: true, signal }
  );
  window.navigation?.addEventListener(
    'currententrychange',
    () => {
      if (!isCurrent()) stop();
    },
    { signal }
  );
  window.addEventListener('pageshow', restore, { signal });
  observer.observe(document.body);
  restore();
  return {
    stop,
    // A second reload while the shell is short must not turn a saved
    // mid-page offset into an instruction to jump to the footer.
    pending: () => !signal.aborted && isCurrent() && outOfReach(maxScroll()),
  };
}

export function trackStorefrontDocumentScroll() {
  const key = window.navigation?.currentEntry?.key;
  if (!key) return;
  const restoration = restorePosition(key);
  const onPageHide = () => {
    if (!restoration?.pending()) rememberPosition();
    restoration?.stop();
  };
  window.addEventListener('pagehide', onPageHide);
  return () => {
    window.removeEventListener('pagehide', onPageHide);
    restoration?.stop();
  };
}
