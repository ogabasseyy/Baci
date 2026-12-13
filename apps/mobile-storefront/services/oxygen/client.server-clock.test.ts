import { oxygenServerNow, resetOxygenServerClock } from '@baci/shared/oxygen';
import { createOxygenClient } from './client';

const id = '11111111-1111-4111-8111-111111111111';
const profile = {
  apiOrigin: 'https://staging.example',
  authOrigin: 'https://auth.example',
  merchantId: id,
  merchantSlug: 'shop',
};
const session = async () => ({ access_token: 'test', user: { id } });

const snapshotPayload = {
  workflowId: id,
  version: 1,
  stage: 'eligibility_required',
  environment: 'staging',
  executionEnabled: true,
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
  state: {},
};

afterEach(() => {
  resetOxygenServerClock();
  jest.useRealTimers();
});

it('calibrates the Oxygen server clock from trusted HTTP Date response headers', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-13T10:12:20Z'));

  const transport = jest.fn().mockResolvedValue(
    new Response(JSON.stringify(snapshotPayload), {
      status: 200,
      headers: { Date: 'Sun, 13 Dec 2026 09:16:23 GMT' },
    })
  );
  const client = createOxygenClient({
    profile,
    getSession: session,
    fetch: transport,
  });

  await client.snapshot(id);

  expect(oxygenServerNow()).toBe(Date.parse('2026-12-13T09:16:23Z'));
});

it('does not calibrate the Oxygen server clock from redirected responses', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-13T10:12:20Z'));

  const transport = jest.fn().mockResolvedValue({
    redirected: true,
    url: 'https://untrusted.example/api',
    ok: true,
    status: 200,
    headers: new Headers({ Date: 'Sun, 13 Dec 2026 09:16:23 GMT' }),
    json: async () => snapshotPayload,
  });
  const client = createOxygenClient({
    profile,
    getSession: session,
    fetch: transport,
  });

  await expect(client.snapshot(id)).rejects.toThrow();
  expect(oxygenServerNow()).toBe(Date.parse('2026-12-13T10:12:20Z'));
});
