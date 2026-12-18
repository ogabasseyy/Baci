import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { COOKIE_CONSENT_KEY } from './cookie-consent-types';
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
  vi.useRealTimers();
  localStorage.clear();
});

function consent() {
  return <DeferredCookieConsent merchantSlug="ogabassey" />;
}

async function interact() {
  fireEvent.click(document.body);
  fireEvent.keyDown(document.body, { key: 'Enter' });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(7000);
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
  const open = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cookie settings' }));
      await import('./cookie-consent');
    });
  };
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
  await open();
  fireEvent.click(screen.getByRole('checkbox', { name: /Analytics/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(isCookieAllowed('analytics')).toBe(true);
  expect(isCookieAllowed('marketing')).toBe(false);
  await open();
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
