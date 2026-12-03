import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NotificationsPage from './page';

const mocks = vi.hoisted(() => ({
  authenticated: true,
  get: vi.fn(),
  patch: vi.fn(),
}));
const merchantId = '9c0f454e-fead-40bc-9aa3-81f8cf4f6014';
const interestId = '7e58f4e3-ddb0-48d1-a253-b11452a6b79b';
const goalId = '47ffe36f-1b7c-4b1e-a2ce-5b1af6ef5a20';
const endpoint = '/api/storefront/customer/savings/notifications';

vi.mock('next/link', () => ({
  default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    merchant: { id: merchantId },
    loading: false,
    basePath: '/store',
  }),
}));
vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => ({
    customer: mocks.authenticated ? { id: 'customer' } : null,
    isAuthenticated: mocks.authenticated,
    isLoading: false,
  }),
}));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: mocks.patch }));

const inbox = () =>
  Response.json({
    notifications: [
      {
        id: interestId,
        goalId: null,
        type: 'interest_credited',
        title: 'Interest added',
        body: 'Your savings earned interest.',
        createdAt: '2026-11-27T12:00:00Z',
        readAt: null,
      },
      {
        id: goalId,
        goalId: null,
        type: 'milestone',
        title: 'Savings milestone',
        body: 'You reached a new milestone.',
        createdAt: '2026-11-26T12:00:00Z',
        readAt: null,
      },
    ],
    preferences: {
      encouragementEnabled: true,
      weeklySummaryEnabled: true,
      interestAlertsEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
      timeZone: 'Africa/Lagos',
    },
    deliveryEnabled: true,
  });

beforeEach(() => {
  mocks.authenticated = true;
  mocks.get.mockReset().mockImplementation(async () => inbox());
  mocks.patch
    .mockReset()
    .mockImplementation(async () => Response.json({ success: true }));
  vi.stubGlobal('fetch', mocks.get);
});

afterEach(() => vi.unstubAllGlobals());

it('offers a merchant-scoped sign-in without fetching an inbox for a guest', () => {
  mocks.authenticated = false;
  render(<NotificationsPage />);
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/store/account/login?redirect=%2Fstore%2Faccount%2Fnotifications'
  );
  expect(mocks.get).not.toHaveBeenCalled();
});

it('loads real inbox fields, filters unread and writes a scoped read receipt', async () => {
  const user = userEvent.setup();
  render(<NotificationsPage />);
  await screen.findByRole('heading', { name: 'Interest added' });
  expect(mocks.get).toHaveBeenCalledWith(
    `${endpoint}?merchantId=${merchantId}`,
    expect.objectContaining({ cache: 'no-store' })
  );
  expect(screen.getByRole('link', { name: 'Back to account' })).toHaveAttribute(
    'href',
    '/store/account'
  );

  await user.click(screen.getByRole('button', { name: 'Unread (2)' }));
  await user.click(
    screen.getByRole('button', { name: 'Mark as read: Interest added' })
  );
  await screen.findByRole('button', { name: 'Unread (1)' });
  expect(
    screen.queryByRole('heading', { name: 'Interest added' })
  ).not.toBeInTheDocument();
  expect(mocks.patch).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ merchantId, readNotificationId: interestId }),
    })
  );
  await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
  await screen.findByRole('heading', { name: 'All caught up' });
  await user.click(screen.getByRole('button', { name: 'All' }));
  const readItem = screen
    .getAllByRole('listitem')
    .find((item) => within(item).queryByText('Interest added'));
  if (!readItem) throw new Error('Expected the read item to remain in All');
  expect(within(readItem).queryByText('Unread')).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'Hide for this visit: Interest added' })
  );
  expect(
    screen.queryByRole('heading', { name: 'Interest added' })
  ).not.toBeInTheDocument();
  expect(mocks.patch).toHaveBeenCalledTimes(2);
});

it('can retry load failures and retains items whose read receipt failed', async () => {
  mocks.get.mockResolvedValueOnce(new Response(null, { status: 503 }));
  mocks.patch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const user = userEvent.setup();
  render(<NotificationsPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Couldn’t load notifications.'
  );
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await user.click(
    await screen.findByRole('button', { name: 'Mark all as read' })
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'couldn’t be marked as read'
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Unread (1)' })
    ).toBeInTheDocument()
  );
  expect(
    screen.getByRole('button', { name: 'Mark as read: Interest added' })
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Mark as read: Savings milestone' })
  ).not.toBeInTheDocument();
});
