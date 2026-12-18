import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import { COOKIE_CONSENT_KEY } from './cookie-consent-types';
import {
  DeferredCookieConsent,
  resetCookieConsentDialogLoaderForTest,
} from './deferred-cookie-consent';

const mocks = vi.hoisted(() => ({
  waitForLcp: vi.fn<() => Promise<void>>(),
  loadDialog: vi.fn(),
  shouldFail: false,
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/cart' }));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcp,
}));

vi.mock('./cookie-consent', () => ({
  get CookieConsentDialog() {
    mocks.loadDialog();
    if (mocks.shouldFail) {
      throw new Error('chunk fetch failed');
    }
    return () => <div role="dialog" aria-label="Cookie consent" />;
  },
}));

beforeEach(() => {
  localStorage.clear();
  mocks.shouldFail = false;
  mocks.loadDialog.mockReset();
  mocks.waitForLcp.mockReset();
  mocks.waitForLcp.mockImplementation(() => new Promise(() => {}));
  resetCookieConsentDialogLoaderForTest();
  vi.restoreAllMocks();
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

it('contains chunk failures with a retryable fallback and recovers on Retry click', async () => {
  const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  mocks.shouldFail = true;

  render(<DeferredCookieConsent />);
  fireEvent.click(document.body);

  expect(
    await screen.findByRole('dialog', { name: 'Cookie preferences' })
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Optional tracking stays off until cookie preferences/i)
  ).toBeInTheDocument();
  expect(warnSpy).toHaveBeenCalledWith({
    message: 'Failed to load CookieConsentDialog chunk',
    error: 'chunk fetch failed',
  });

  mocks.shouldFail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

  expect(
    await screen.findByRole('dialog', { name: 'Cookie consent' })
  ).toBeInTheDocument();
  expect(mocks.loadDialog).toHaveBeenCalledTimes(2);
});

it('automatically retries loading the consent dialog when the browser comes back online', async () => {
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  mocks.shouldFail = true;

  render(<DeferredCookieConsent />);
  fireEvent.click(document.body);

  expect(
    await screen.findByRole('dialog', { name: 'Cookie preferences' })
  ).toBeInTheDocument();

  mocks.shouldFail = false;
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });

  expect(
    await screen.findByRole('dialog', { name: 'Cookie consent' })
  ).toBeInTheDocument();
});

it('persists essential-only consent when Essential Only is clicked in the fallback', async () => {
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  mocks.shouldFail = true;

  render(<DeferredCookieConsent />);
  fireEvent.click(document.body);

  expect(
    await screen.findByRole('dialog', { name: 'Cookie preferences' })
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Essential Only' }));

  const stored = JSON.parse(localStorage.getItem(COOKIE_CONSENT_KEY) ?? '{}');
  expect(stored).toMatchObject({
    necessary: true,
    analytics: false,
    marketing: false,
    functional: false,
  });

  await waitFor(
    () => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
    { timeout: 1000 }
  );
});

it('allows cancelling a failed manual load without changing existing preferences', async () => {
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  mocks.shouldFail = true;
  const saved = JSON.stringify({
    necessary: true,
    analytics: true,
    marketing: false,
    functional: false,
  });
  localStorage.setItem(COOKIE_CONSENT_KEY, saved);
  render(<DeferredCookieConsent merchantSlug="ogabassey" />);
  const trigger = screen.getByRole('button', { name: 'Cookie settings' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  expect(localStorage.getItem(COOKIE_CONSENT_KEY)).toBe(saved);
});
