import { waitForLcpWindowEnd } from '@/lib/posthog/wait-for-lcp';
import { runWhenPageActivated } from './run-when-page-activated';

/** Schedule noncritical work once, only for a page the shopper actually visits. */
export function schedulePostLcpActivation(
  callback: () => void,
  {
    flushOnPageHide = false,
    flushOnScroll = false,
    maxWaitMs,
  }: {
    flushOnPageHide?: boolean;
    flushOnScroll?: boolean;
    maxWaitMs?: number;
  } = {}
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const controller = new AbortController();

  function stop() {
    controller.abort();
    window.removeEventListener('pagehide', run);
    window.removeEventListener('scroll', run);
  }

  function run() {
    if (controller.signal.aborted) return;
    stop();
    callback();
  }

  const cancelActivation = runWhenPageActivated(() => {
    if (flushOnPageHide)
      window.addEventListener('pagehide', run, { once: true });
    if (flushOnScroll) {
      window.addEventListener('scroll', run, { once: true, passive: true });
    }
    void waitForLcpWindowEnd(maxWaitMs, undefined, controller.signal).then(run);
  });

  return () => {
    cancelActivation();
    stop();
  };
}
