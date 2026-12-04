import { expect, it, vi } from 'vitest';
import { routeAdminControlState } from './route-admin-control-state';

it('keeps independently observed source and privacy clocks out of an administrative update', async () => {
  const fetch = vi.fn(async (_url: string, options: RequestInit) =>
    Response.json(JSON.parse(String(options.body)))
  );
  const path = '/api/quiz/admin/control-state';
  const response = await routeAdminControlState(
    new Request(`https://edge.example${path}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture' },
      body: JSON.stringify({
        eventId: 'event',
        snapshot: {
          version: 2,
          sourceConfirmedAtMs: 500,
          privacyRevision: 3,
          admissionAgeBlockedCustomerIds: ['customer'],
        },
      }),
    }),
    path,
    {
      secret: 'fixture',
      getCoordinator: () => ({ fetch }),
      readJsonBody: (request) => request.json(),
    }
  );
  expect(await response?.json()).toEqual({
    eventId: 'event',
    snapshot: { version: 2 },
  });
});
