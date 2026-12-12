import { expect, it } from 'vitest';
import {
  approveAuthorization,
  authorizationId,
  callback,
  checkEnrollment,
  consentDetails,
  denyAuthorization,
  getAuthorizationDetails,
  getOrigin,
  getReconnectIntent,
  getUser,
  otherId,
  readIntent,
  redirect,
  setCookie,
  upstream,
  upstreamClientId,
} from './authorization.test-support';

const { decideBuilderOAuthAuthorization } = await import('./actions');
const continuation = '/auth/builder-oauth/continue';

function decision(choice: string, value = authorizationId) {
  const formData = new FormData();
  formData.set('authorizationId', value);
  formData.set('decision', choice);
  return decideBuilderOAuthAuthorization(formData);
}

it('rejects invalid authorization IDs and cross-origin actions before looking up consent', async () => {
  await expect(decision('approve', 'bad')).rejects.toThrow('not-found');
  getOrigin.mockReturnValue('https://example.com');
  await expect(decision('approve')).rejects.toThrow('not-found');
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
  expect(approveAuthorization).not.toHaveBeenCalled();
});

it('approves an enrolled owner through the normal upstream consent action', async () => {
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
  const destination = `${callback}?code=enrolled&state=verified-state`;
  approveAuthorization.mockResolvedValue({
    data: { redirect_url: destination },
    error: null,
  });
  await expect(decision('approve')).rejects.toThrow(continuation);
  expect(approveAuthorization).toHaveBeenCalledExactlyOnceWith(
    authorizationId,
    { skipBrowserRedirect: true }
  );
  expect(setCookie).toHaveBeenCalledWith(
    '__Host-baci-builder-continuation',
    JSON.stringify({ kind: 'callback', value: destination }),
    expect.objectContaining({ secure: true, httpOnly: true })
  );
  expect(checkEnrollment).toHaveBeenCalledOnce();
});

it.each([
  'https://preview.usebaci.com',
  'https://www.usebaci.com',
  'https://builder-mcp.usebaci.com',
  'null',
])('confines consent submissions to the configured production origin and rejects %s', async (origin) => {
  getOrigin.mockReturnValue(origin);
  await expect(decision('approve')).rejects.toThrow('not-found');
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('rejects a form with competing choices before touching Supabase OAuth', async () => {
  const form = new FormData();
  form.append('authorizationId', authorizationId);
  form.append('decision', 'deny');
  form.append('decision', 'approve');
  await expect(decideBuilderOAuthAuthorization(form)).rejects.toThrow(
    'not-found'
  );
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('approves only after rereading the authorization and redirects to the trusted callback', async () => {
  const destination = `${callback}?code=test&state=test`;
  approveAuthorization.mockResolvedValue({
    data: { redirect_url: destination },
  });
  await expect(decision('approve')).rejects.toThrow(continuation);
  expect(setCookie).toHaveBeenCalledWith(
    '__Host-baci-builder-continuation',
    JSON.stringify({ kind: 'callback', value: destination }),
    expect.objectContaining({ secure: true, httpOnly: true })
  );
  expect(getAuthorizationDetails).toHaveBeenCalledBefore(approveAuthorization);
  expect(approveAuthorization).toHaveBeenCalledWith(authorizationId, {
    skipBrowserRedirect: true,
  });
  expect(denyAuthorization).not.toHaveBeenCalled();
});

it('denies only after rereading the authorization and rejects an untrusted callback', async () => {
  denyAuthorization.mockResolvedValue({
    data: { redirect_url: 'https://example.com/other?error=access_denied' },
  });
  await expect(decision('deny')).rejects.toThrow('not-found');
  expect(denyAuthorization).toHaveBeenCalledWith(authorizationId, {
    skipBrowserRedirect: true,
  });
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});

it('honors decline when a grant becomes auto-approved during a pending form submission', async () => {
  const destination = `${callback}?code=test&state=test&iss=${encodeURIComponent(`${upstream}/auth/v1`)}`;
  getAuthorizationDetails
    .mockResolvedValueOnce({ data: { redirect_url: destination }, error: null })
    .mockResolvedValue({
      data: null,
      error: Error('Authorization is no longer pending'),
    });
  await expect(decision('deny')).rejects.toThrow(
    '/auth/builder-oauth/authorize?cancelled=1'
  );
  expect(redirect).toHaveBeenCalledExactlyOnceWith(
    '/auth/builder-oauth/authorize?cancelled=1'
  );
  expect(getAuthorizationDetails).toHaveBeenCalledExactlyOnceWith(
    authorizationId
  );
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(denyAuthorization).not.toHaveBeenCalled();
});

it('rejects an issuer mismatch on the fresh approval redirect too', async () => {
  approveAuthorization.mockResolvedValue({
    data: {
      redirect_url: `${callback}?code=test&state=test&iss=https%3A%2F%2Fbuilder-auth.usebaci.com`,
    },
  });
  await expect(decision('approve')).rejects.toThrow('not-found');
  expect(redirect).not.toHaveBeenCalled();
});

it('returns a denial through the dedicated callback', async () => {
  const destination = `${callback}?error=access_denied&state=test`;
  denyAuthorization.mockResolvedValue({ data: { redirect_url: destination } });
  await expect(decision('deny')).rejects.toThrow(continuation);
  expect(setCookie).toHaveBeenCalledWith(
    '__Host-baci-builder-continuation',
    JSON.stringify({ kind: 'callback', value: destination }),
    expect.objectContaining({ secure: true, httpOnly: true })
  );
  expect(approveAuthorization).not.toHaveBeenCalled();
});
