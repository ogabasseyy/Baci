import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DeferredCookieConsent } from './deferred-cookie-consent';

vi.mock('./cookie-consent', () => ({
  CookieConsent: () => <div role="dialog" aria-label="Cookie consent" />,
}));

it('loads the consent interface after the first frame', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    frames.push(callback)
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  try {
    const view = render(<DeferredCookieConsent />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => frames.shift()?.(0));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => frames.shift()?.(16));
    expect(
      await screen.findByRole('dialog', { name: 'Cookie consent' })
    ).toBeInTheDocument();
    view.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});
