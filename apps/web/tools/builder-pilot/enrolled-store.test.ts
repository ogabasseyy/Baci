import { expect, it, vi } from 'vitest';
import {
  createEnrolledPilotStore,
  type ProvisionPilotDraft,
} from './enrolled-store';

const provisionPrivatePilotStore = vi.fn<ProvisionPilotDraft>();

const enrollment = {
  enrollmentId: '51355847-5ad2-492b-aa6a-10b288655a43',
  email: 'pilot@example.test',
  notBefore: Date.parse('2020-01-01T00:00:00Z'),
  businessName: 'Pilot Studio',
  requestedSlug: 'pilot-studio',
};
const actorUserId = 'eaa2ac3b-ca1a-4ad2-966f-8f1834086b72';
const existingActorUserId = '2b19b453-0d53-4e34-9b19-f7d910144a0c';
const merchantId = '948eb5bb-a1ad-4b5e-9422-2240f4d2f550';
const accessToken = 'synthetic.linked.bearer';

function fixture(
  identity: { id: string; email: string; created_at?: string } = {
    id: actorUserId,
    email: enrollment.email,
  },
  existingMerchant?: string,
  faults: { loseDraftResponse?: boolean; failFirstRetirement?: boolean } = {}
) {
  let row:
    | { actorUserId: string; merchantId: string | null; status: string }
    | undefined;
  const query = vi.fn(async (sql: string, values: string[]) => {
    if (sql.includes('INSERT INTO')) {
      row ??= { actorUserId: values[1], merchantId: null, status: 'active' };
    }
    if (sql.startsWith('UPDATE')) {
      if (!row) throw Error('Enrollment is missing');
      if (faults.failFirstRetirement) {
        faults.failFirstRetirement = false;
        throw Error('Retirement interrupted');
      }
      row.status = 'revoked';
    }
    return { rows: row ? [row] : [] };
  });
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/auth/v1/user') {
      return Response.json({
        created_at: new Date(enrollment.notBefore).toISOString(),
        ...identity,
        email_confirmed_at: '2026-12-03T00:00:00Z',
      });
    }
    if (url.pathname !== '/rest/v1/merchants') throw Error('Unexpected route');
    if (!url.searchParams.has('id')) {
      const existing = existingMerchant ?? row?.merchantId;
      return Response.json(existing ? [{ id: existing }] : []);
    }
    expect(url.searchParams.get('id')).toBe(`eq.${merchantId}`);
    expect(url.searchParams.get('user_id')).toBe(`eq.${actorUserId}`);
    expect(url.searchParams.get('is_published')).toBe('eq.false');
    return Response.json([{ id: merchantId }]);
  });
  const create = () =>
    createEnrolledPilotStore(
      { query } as unknown as Parameters<typeof createEnrolledPilotStore>[0],
      { url: 'https://api.example.test', anonKey: 'publishable', fetchImpl },
      enrollment,
      existingActorUserId,
      provisionPrivatePilotStore
    );
  vi.mocked(provisionPrivatePilotStore)
    .mockReset()
    .mockImplementation(async () => {
      if (!row) throw Error('Enrollment is missing');
      row.merchantId = merchantId;
      if (faults.loseDraftResponse) throw Error('Draft response lost');
      return merchantId;
    });
  return { create, query };
}

it('recovers a completed allocation in a new runtime, with no second private draft', async () => {
  const { create } = fixture();
  await expect(create().readTarget()).resolves.toBeNull();
  await expect(create().provision(actorUserId, accessToken)).resolves.toBe(
    merchantId
  );
  await expect(create().readTarget()).resolves.toEqual({
    actorUserId,
    merchantId,
  });
  await expect(create().provision(actorUserId, accessToken)).resolves.toBe(
    merchantId
  );
  expect(provisionPrivatePilotStore).toHaveBeenCalledOnce();
});

it('refuses an authenticated user outside the exact enrollment before any database writes', async () => {
  const { create, query } = fixture({
    id: actorUserId,
    email: 'other@example.test',
  });
  await expect(create().provision(actorUserId, accessToken)).rejects.toThrow(
    'PRIVATE_STORE_PROVISIONING_UNAVAILABLE'
  );
  expect(query).not.toHaveBeenCalled();
  expect(provisionPrivatePilotStore).not.toHaveBeenCalled();
});

it('rejects a pre-existing merchant before reserving the first store', async () => {
  const { create, query } = fixture(undefined, merchantId);
  await expect(create().provision(actorUserId, accessToken)).rejects.toThrow(
    'PRIVATE_STORE_PROVISIONING_UNAVAILABLE'
  );
  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(
    true
  );
  expect(provisionPrivatePilotStore).not.toHaveBeenCalled();
});

it('requires retirement before admission and finishes the prior allocation after interruption', async () => {
  const { create } = fixture(undefined, undefined, {
    failFirstRetirement: true,
  });
  await expect(create().provision(actorUserId, accessToken)).rejects.toThrow(
    'Retirement interrupted'
  );
  await expect(create().readTarget()).resolves.toBeNull();
  await expect(create().provision(actorUserId, accessToken)).resolves.toBe(
    merchantId
  );
  await expect(create().readTarget()).resolves.toEqual({
    actorUserId,
    merchantId,
  });
  expect(provisionPrivatePilotStore).toHaveBeenCalledOnce();
});

it('reconciles a committed allocation when the draft response is lost', async () => {
  const { create } = fixture(undefined, undefined, { loseDraftResponse: true });
  await expect(create().provision(actorUserId, accessToken)).resolves.toBe(
    merchantId
  );
  expect(provisionPrivatePilotStore).toHaveBeenCalledOnce();
});

it('rejects the exact email if its account predates the operator enrollment', async () => {
  const { create, query } = fixture({
    id: actorUserId,
    email: enrollment.email,
    created_at: new Date(enrollment.notBefore - 1).toISOString(),
  });
  await expect(create().provision(actorUserId, accessToken)).rejects.toThrow(
    'PRIVATE_STORE_PROVISIONING_UNAVAILABLE'
  );
  expect(query).not.toHaveBeenCalled();
});
