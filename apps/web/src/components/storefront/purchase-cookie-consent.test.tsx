import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CONSENT_CLOSE_ANIMATION_MS,
  COOKIE_CONSENT_KEY,
  POST_LCP_CONSENT_DELAY_MS,
} from './cookie-consent-types';
import {
  DeferredCookieConsent,
  resetCookieConsentDialogLoaderForTest,
} from './deferred-cookie-consent';
import { isCookieAllowed } from './is-cookie-allowed';

const route = vi.hoisted(() => ({ pathname: '/cart' }));
vi.mock('next/link', () => ({
  default: (props: React.ComponentProps<'a'>) => (
    <a href={props.href}>{props.children}</a>
  ),
}));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));
vi.mock('@/hooks/use-merchant-client', () => ({ useMerchantSafe: () => null }));
vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: async () => undefined,
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetCookieConsentDialogLoaderForTest();
  localStorage.clear();
  route.pathname = '/cart';
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

function consent() {
  return <DeferredCookieConsent merchantSlug="ogabassey" />;
}

async function openSettings() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cookie settings' }));
    await import('./cookie-consent');
  });
}

async function interact() {
  fireEvent.click(document.body);
  fireEvent.keyDown(document.body, { key: 'Enter' });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POST_LCP_CONSENT_DELAY_MS);
    await import('./cookie-consent');
  });
}

it.each([
  '/cart',
  '/ogabassey/cart/',
  '/ogabassey.com/cart',
  '/checkout',
  '/ogabassey/checkout/bnpl',
])('does not prompt or grant consent after interaction and idle time on %s', async (path) => {
  route.pathname = path;
  render(consent());
  await interact();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
  expect(isCookieAllowed('marketing')).toBe(false);
  expect(isCookieAllowed('analytics')).toBe(false);
  expect(screen.getByRole('button', { name: 'Cookie settings' })).toBeVisible();
});

it('clears an active banner during purchase and prompts again on return to browsing', async () => {
  route.pathname = '/ogabassey/products/cart-organizer';
  const view = render(consent());
  await interact();
  expect(screen.getByRole('dialog')).toBeVisible();
  route.pathname = '/cart';
  view.rerender(consent());
  expect(screen.queryByRole('dialog')).toBeNull();
  route.pathname = '/checkout';
  view.rerender(consent());
  await interact();
  expect(screen.queryByRole('dialog')).toBeNull();
  route.pathname = '/products';
  view.rerender(consent());
  await interact();
  expect(screen.getByRole('dialog')).toBeVisible();
});

it('allows manual changes, cancellation and reopening without losing saved choices', async () => {
  const view = render(consent());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
  await openSettings();
  fireEvent.click(screen.getByRole('checkbox', { name: /Analytics/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));
  await act(async () =>
    vi.advanceTimersByTimeAsync(CONSENT_CLOSE_ANIMATION_MS)
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(isCookieAllowed('analytics')).toBe(true);
  expect(isCookieAllowed('marketing')).toBe(false);
  await openSettings();
  expect(screen.getByRole('checkbox', { name: /Analytics/ })).toBeChecked();
  route.pathname = '/checkout';
  view.rerender(consent());
  expect(screen.queryByRole('dialog')).toBeNull();
  route.pathname = '/products';
  view.rerender(consent());
  await interact();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the existing prompt for other merchants', async () => {
  render(<DeferredCookieConsent merchantSlug="another-store" />);
  await interact();
  expect(screen.getByRole('dialog')).toBeVisible();
});

function saveMarketingChoice(marketing: boolean) {
  localStorage.setItem(
    COOKIE_CONSENT_KEY,
    JSON.stringify({
      necessary: true,
      analytics: false,
      functional: false,
      marketing,
    })
  );
}

it('keeps the withdrawal editable when storage rejects a save and reports the unchanged choice', async () => {
  saveMarketingChoice(true);
  render(consent());
  await openSettings();
  fireEvent.click(screen.getByRole('checkbox', { name: /Marketing/ }));
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('Storage full', 'QuotaExceededError');
  });
  const save = screen.getByRole('button', { name: 'Save Preferences' });
  fireEvent.click(save);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Your saved choice has not changed'
  );
  expect(isCookieAllowed('marketing')).toBe(true);
  expect(screen.getByRole('checkbox', { name: /Marketing/ })).not.toBeChecked();
  fireEvent.click(save);
  expect(isCookieAllowed('marketing')).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('reloads a withdrawal made in another tab before an older draft can restore marketing', async () => {
  saveMarketingChoice(true);
  render(consent());
  await openSettings();
  const analytics = screen.getByRole('checkbox', { name: /Analytics/ });
  fireEvent.click(analytics);
  saveMarketingChoice(false);
  const save = screen.getByRole('button', { name: 'Save Preferences' });
  fireEvent.click(save);
  expect(isCookieAllowed('marketing')).toBe(false);
  expect(isCookieAllowed('analytics')).toBe(false);
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Review the latest settings'
  );
  expect(screen.getByRole('checkbox', { name: /Marketing/ })).not.toBeChecked();
  expect(analytics).not.toBeChecked();
  fireEvent.click(analytics);
  fireEvent.click(save);
  expect(isCookieAllowed('analytics')).toBe(true);
  expect(isCookieAllowed('marketing')).toBe(false);
});
