import { expect, it } from 'vitest';
import {
  actorUserId,
  authorizationId,
  checkEnrollment,
  consentDetails,
  getAuthorizationDetails,
  getReconnectIntent,
  otherId,
  readIntent,
  upstreamClientId,
} from './authorization.test-support';

const { createClient } = await import('@/lib/supabase/server');
const { readBuilderConsent } = await import('./read-builder-consent');

it('rejects a caller outside the configured pilot owner before querying OAuth', async () => {
  const supabase = await createClient();
  await expect(
    readBuilderConsent(supabase, authorizationId, otherId)
  ).resolves.toBeNull();
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
  await expect(
    readBuilderConsent(supabase, authorizationId, actorUserId)
  ).resolves.toEqual({ kind: 'pending' });
  expect(getAuthorizationDetails).toHaveBeenCalledOnce();
  expect(checkEnrollment).not.toHaveBeenCalled();
});

it('accepts a completed enrollment through the signed reconnect intent and caller RLS', async () => {
  const supabase = await createClient();
  const enrollmentId = '20e6bf89-cd0e-46cf-8907-90db5809fdbb';
  getReconnectIntent.mockReturnValue({ value: 'signed-intent' });
  readIntent.mockReturnValue({
    upstreamClientId,
    intent: { enrollmentId },
  });
  checkEnrollment.mockResolvedValue({ data: true, error: null });
  getAuthorizationDetails.mockResolvedValue({
    data: { ...consentDetails, user: { id: otherId } },
    error: null,
  });
  await expect(
    readBuilderConsent(supabase, authorizationId, otherId)
  ).resolves.toEqual({ kind: 'pending' });
  expect(checkEnrollment).toHaveBeenCalledExactlyOnceWith(
    'is_builder_pilot_enrolled',
    { p_enrollment: enrollmentId }
  );
});

it('refuses an unrelated account even with a valid signed reconnect intent', async () => {
  const supabase = await createClient();
  getReconnectIntent.mockReturnValue({ value: 'signed-intent' });
  readIntent.mockReturnValue({
    upstreamClientId,
    intent: { enrollmentId: '20e6bf89-cd0e-46cf-8907-90db5809fdbb' },
  });
  await expect(
    readBuilderConsent(supabase, authorizationId, otherId)
  ).resolves.toBeNull();
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it('checks the actor allocation through RLS on self-service reconnect', async () => {
  const supabase = await createClient();
  const enrollmentId = '20e6bf89-cd0e-46cf-8907-90db5809fdbb';
  getReconnectIntent.mockReturnValue({ value: 'signed-intent' });
  readIntent.mockReturnValue({
    upstreamClientId,
    intent: { enrollmentId },
    selfService: true,
  });
  checkEnrollment
    .mockResolvedValueOnce({ data: false, error: null })
    .mockResolvedValueOnce({ data: true, error: null });
  getAuthorizationDetails.mockResolvedValue({
    data: { ...consentDetails, user: { id: otherId } },
    error: null,
  });
  await expect(
    readBuilderConsent(supabase, authorizationId, otherId)
  ).resolves.toEqual({ kind: 'pending' });
  expect(checkEnrollment.mock.calls).toEqual([
    ['is_builder_pilot_enrolled', { p_enrollment: enrollmentId }],
    [
      'is_builder_pilot_enrolled',
      { p_enrollment: '346dd028-2da4-561d-923a-743623440900' },
    ],
  ]);
});
