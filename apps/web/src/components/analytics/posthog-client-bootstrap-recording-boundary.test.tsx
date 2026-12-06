// @vitest-environment jsdom

import { startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PostHogClientBootstrap } from './posthog-client-bootstrap';

let pathname = '/checkout';

const mocks = vi.hoisted(() => ({
  stopCheckoutRecordingBeforeLeaving: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}));

vi.mock('@/lib/posthog/checkout-recording-boundary', () => ({
  stopCheckoutRecordingBeforeLeaving: mocks.stopCheckoutRecordingBeforeLeaving,
}));

vi.mock('@/lib/posthog/schedule-idle-boot', () => ({
  scheduleIdleBoot: () => () => undefined,
}));

function App({ path }: { path: string }) {
  return (
    <>
      <p key={path}>{path === '/account' ? 'account details' : 'checkout'}</p>
      <PostHogClientBootstrap />
    </>
  );
}

describe('PostHogClientBootstrap recording boundary', () => {
  afterEach(() => {
    pathname = '/checkout';
    vi.unstubAllGlobals();
  });

  it('stops recording before a DOM observer receives the next route', async () => {
    // No act(): it would flush effects before observers run, hiding the
    // difference between the layout phase and a passive effect.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const observed: string[] = [];
    // rrweb records through a MutationObserver and drops it when stopped.
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          observed.push(node.textContent ?? '');
        }
      }
    });
    mocks.stopCheckoutRecordingBeforeLeaving.mockImplementation(
      (next: string) => {
        if (next === '/account') {
          observer.disconnect();
        }
      }
    );

    root.render(<App path={pathname} />);
    await vi.waitFor(() => expect(host.textContent).toContain('checkout'));
    observer.observe(host, { childList: true, subtree: true });

    pathname = '/account';
    startTransition(() => root.render(<App path={pathname} />));
    await vi.waitFor(() =>
      expect(host.textContent).toContain('account details')
    );

    expect(mocks.stopCheckoutRecordingBeforeLeaving).toHaveBeenLastCalledWith(
      '/account'
    );
    expect(observed).toEqual([]);

    observer.disconnect();
    root.unmount();
    host.remove();
  });
});
