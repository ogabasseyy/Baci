import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { sanitizeRelativeRedirectPath } from '@/lib/auth-redirect';
import {
  approveAuthorization,
  authorizationId,
  callback,
  denyAuthorization,
  getAuthorizationDetails,
  getUser,
  redirect,
} from './authorization.test-support';

const { BuilderOAuthConsent } = await import('./builder-oauth-consent');

function page(value: string | string[] = authorizationId) {
  return BuilderOAuthConsent({
    searchParams: Promise.resolve({ authorization_id: value }),
  });
}

it('sends signed-out users through the normal login flow with the validated consent return path', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(page()).rejects.toThrow('/login?');
  const login = new URL(redirect.mock.calls[0][0], 'https://usebaci.com');
  expect(sanitizeRelativeRedirectPath(login.searchParams.get('redirect'))).toBe(
    `/auth/builder-oauth/authorize?authorization_id=${authorizationId}`
  );
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('shows the consent prompt without exposing upstream user or client fields', async () => {
  render(await page());
  expect(
    screen.getByRole('heading', { name: 'Connect Baci Storefront Builder' })
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Allow linked access' })
  ).toBeVisible();
  expect(screen.getByRole('button', { name: 'Decline' })).toBeVisible();
  expect(screen.queryByText('private@example.com')).toBeNull();
  expect(screen.queryByText('Upstream metadata')).toBeNull();
  expect(getUser).toHaveBeenCalledBefore(getAuthorizationDetails);
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(denyAuthorization).not.toHaveBeenCalled();
});

it.each([
  authorizationId.toUpperCase(),
  `${authorizationId}\n`,
  '5deac4bd-8179-40c7-ae8c-869fa2f7a926',
  '//example.com',
])('rejects malformed authorization IDs %s before creating the login URL', async (badId) => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(page(badId)).rejects.toThrow('not-found');
  expect(redirect).not.toHaveBeenCalled();
});

it('renders local cancellation without fetching the account or OAuth authorization', async () => {
  render(
    await BuilderOAuthConsent({
      searchParams: Promise.resolve({ cancelled: '1' }),
    })
  );
  expect(
    screen.getByRole('heading', {
      name: 'Baci Storefront Builder reconnect stopped',
    })
  ).toBeVisible();
  expect(
    screen.getByText('Your existing Baci account permission remains in place.')
  ).toBeVisible();
  expect(getUser).not.toHaveBeenCalled();
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('rejects duplicate authorization query parameters', async () => {
  await expect(page([authorizationId, authorizationId])).rejects.toThrow(
    'not-found'
  );
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('explains existing permission and lets the owner stop reconnecting without following the callback', async () => {
  getAuthorizationDetails.mockResolvedValue({
    data: { redirect_url: `${callback}?code=test&state=test` },
    error: null,
  });
  render(await page());
  expect(
    screen.getByRole('button', { name: 'Stop reconnecting' })
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Continue reconnecting' })
  ).toBeVisible();
  expect(
    screen.getByText(
      /stopping here leaves your existing Baci account permission in place/i
    )
  ).toBeVisible();
  expect(redirect).not.toHaveBeenCalled();
});
