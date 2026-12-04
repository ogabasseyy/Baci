import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DeferredCookieConsent } from './deferred-cookie-consent';

const mocks = vi.hoisted(() => ({
  waitForLcp: vi.fn<() => Promise<void>>(),
  loadDialog: vi.fn(),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcp,
}));

vi.mock('./cookie-consent', () => {
  mocks.loadDialog();
  return {
    CookieConsentDialog: () => (
      <div role="dialog" aria-label="Cookie consent" />
    ),
  };
});

beforeEach(() => {
  localStorage.clear();
  mocks.waitForLcp.mockImplementation(() => new Promise(() => {}));
});

it('does not fetch the consent UI before it can be shown', async () => {
  render(<DeferredCookieConsent />);

  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(mocks.waitForLcp).toHaveBeenCalled();
  expect(mocks.loadDialog).not.toHaveBeenCalled();

  fireEvent.click(document.body);
  expect(
    await screen.findByRole('dialog', { name: 'Cookie consent' })
  ).toBeInTheDocument();
  expect(mocks.loadDialog).toHaveBeenCalledTimes(1);
});
