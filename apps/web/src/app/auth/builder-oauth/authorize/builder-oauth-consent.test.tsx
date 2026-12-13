import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  approveAuthorization,
  authorizationId,
  callback,
  checkEnrollment,
  consentDetails,
  denyAuthorization,
  getAuthorizationDetails,
  getReconnectIntent,
  getUser,
  otherId,
  readIntent,
  redirect,
  upstreamClientId,
} from './authorization.test-support';

vi.mock('@/components/login-form', () => ({
  default: ({ redirectTo }: { redirectTo: string }) => (
    <output>{redirectTo}</output>
  ),
}));

const { LoginPageContent } = await import(
  '@/app/(auth)/login/login-page-content'
);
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
  expect(login.pathname).toBe('/login');
  render(
    await LoginPageContent({
      searchParams: Promise.resolve(Object.fromEntries(login.searchParams)),
    })
  );
  expect(screen.getByRole('status')).toHaveTextContent(
    `/auth/builder-oauth/authorize?authorization_id=${authorizationId}`
  );
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('shows normal approval to a previously enrolled owner on the signed existing-account path', async () => {
  getUser.mockResolvedValue({ data: { user: { id: otherId } }, error: null });
  getReconnectIntent.mockReturnValue({ value: 'signed-intent' });
  readIntent.mockReturnValue({
    upstreamClientId,
    intent: { enrollmentId: '20e6bf89-cd0e-46cf-8907-90db5809fdbb' },
  });
  checkEnrollment.mockResolvedValue({ data: true, error: null });
  getAuthorizationDetails.mockResolvedValue({
    data: { ...consentDetails, user: { id: otherId } },
    error: null,
  });
  render(await page());
  expect(
    screen.getByRole('button', { name: 'Allow linked access' })
  ).toBeVisible();
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(checkEnrollment).toHaveBeenCalledOnce();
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
  expect(
    screen.getByText(
      /contact your Baci pilot operator to remove the existing permission/i
    )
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

it('continues an existing grant to the dedicated broker after exactly one authorization lookup', async () => {
  const destination = `${callback}?code=test&state=test`;
  getAuthorizationDetails
    .mockResolvedValueOnce({ data: { redirect_url: destination }, error: null })
    .mockResolvedValue({
      data: null,
      error: Error('Authorization is no longer pending'),
    });
  await expect(page()).rejects.toThrow(destination);
  expect(redirect).toHaveBeenCalledExactlyOnceWith(destination);
  expect(getAuthorizationDetails).toHaveBeenCalledExactlyOnceWith(
    authorizationId
  );
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(denyAuthorization).not.toHaveBeenCalled();
});

it('offers a safe restart when a signed-in account cannot continue the builder connection', async () => {
  getUser.mockResolvedValue({ data: { user: { id: otherId } }, error: null });
  getReconnectIntent.mockReturnValue({ value: 'signed-intent' });
  readIntent.mockReturnValue({
    upstreamClientId,
    intent: { enrollmentId: '20e6bf89-cd0e-46cf-8907-90db5809fdbb' },
  });
  checkEnrollment.mockResolvedValue({ data: false, error: null });
  render(await page());
  expect(
    screen.getByRole('heading', { name: 'Restart your Baci connection' })
  ).toBeVisible();
  expect(screen.getByText(/return to ChatGPT/i)).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  expect(document.body.textContent).not.toContain(otherId);
  expect(document.body.textContent).not.toContain(authorizationId);
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});
