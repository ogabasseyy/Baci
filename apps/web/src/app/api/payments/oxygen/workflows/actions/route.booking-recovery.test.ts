import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  rate: vi.fn(),
  connect: vi.fn(),
  perform: vi.fn(),
}));
vi.mock('@/lib/api-auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  authenticateApiRequest: m.auth,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: m.csrf }));
vi.mock('@/lib/rate-limit', () => ({
  checkOxygenProviderRateLimit: m.rate,
}));
vi.mock('@/lib/payments/oxygen/runtime-connection', () => ({
  connectOxygenRuntime: m.connect,
}));

vi.mock('@/lib/payments/oxygen/runtime-service', () => ({
  performOxygenAction: m.perform,
  readOxygenSnapshot: vi.fn(),
}));

import { OxygenExistingBvnPreflightError } from '@/lib/payments/oxygen/existing-bvn';
import { OxygenProviderFailure } from '@/lib/payments/oxygen/provider';
import { POST } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OXYGEN_ENFORCE_BOOKING_HOME_ADDRESS', undefined);
  m.rate.mockReturnValue({ allowed: true });
  m.csrf.mockResolvedValue({ valid: true });
  m.auth.mockResolvedValue({ error: 'Unauthorized' });
});
afterEach(() => vi.unstubAllEnvs());
it('returns only a static safe statement code for the known rejected booking', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    partnerReference: 'partner',
    hosts: new Set(),
  });
  m.perform.mockRejectedValue(
    new OxygenProviderFailure('rejected', 'OXYGEN_STATEMENT_REQUIRED')
  );
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: {
          action: 'book',
          equityPercentage: 25,
          tenure: 3,
          homeAddress: {
            street: 'Example',
            city: 'Ikeja',
            state: 'Lagos',
            lga: 'Ikeja',
            house_number: '4',
          },
        },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_STATEMENT_REQUIRED',
    error:
      'Oxygen needs a valid bank statement before it can prepare your payment plan. Please contact support to complete the bank statement step. Your application is saved.',
  });
});
it('returns safe email-link instructions for the observed eligibility response', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    partnerReference: 'partner',
    hosts: new Set(),
  });
  m.perform.mockRejectedValue(
    new OxygenProviderFailure('rejected', 'OXYGEN_STATEMENT_LINK_SENT')
  );
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        version: 1,
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        command: { action: 'refresh_eligibility' },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_STATEMENT_LINK_SENT',
    error:
      'Oxygen sent bank-statement linking instructions to the applicant’s email. Check your email, then return here to check your payment options. Your application is saved.',
  });
});
it('returns static invalid-code copy for the known rejected OTP without raw provider details', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    partnerReference: 'partner',
    hosts: new Set(),
  });
  m.perform.mockRejectedValue(
    new OxygenProviderFailure('rejected', 'OXYGEN_OTP_INVALID')
  );
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'validate_customer', otp: '123456' },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_OTP_INVALID',
    error: 'That code isn’t valid. Check the six digits or request a new code.',
  });
});

it('returns only a static safe active-loan code for the known rejected booking', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    partnerReference: 'partner',
    hosts: new Set(),
  });
  m.perform.mockRejectedValue(
    new OxygenProviderFailure('rejected', 'OXYGEN_ACTIVE_LOAN')
  );
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: {
          action: 'book',
          equityPercentage: 25,
          tenure: 3,
          homeAddress: {
            street: 'Example',
            city: 'Ikeja',
            state: 'Lagos',
            lga: 'Ikeja',
            house_number: '4',
          },
        },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_ACTIVE_LOAN',
    error:
      'Oxygen says you already have an active loan. Please contact support for help continuing your application. Your progress is saved.',
  });
});

it('authenticates once and checks CSRF before counting either action budget', async () => {
  m.auth.mockResolvedValue({ user: { id: 'verified-user' }, supabase: {} });
  m.csrf.mockResolvedValue({ valid: false });
  const r = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      body: '{}',
    })
  );
  expect(r.status).toBe(403);
  expect(m.auth).toHaveBeenCalledOnce();
  expect(m.rate).not.toHaveBeenCalled();
  expect(m.connect).not.toHaveBeenCalled();
});

it.each([
  { createdChannel: 'web', authorization: '', origin: '', enforce: false },
  { createdChannel: 'mobile', authorization: '', origin: '', enforce: false },
  {
    createdChannel: 'web',
    authorization: 'Bearer',
    origin: '',
    enforce: false,
  },
  {
    createdChannel: 'web',
    authorization: 'Bearer web-access-token',
    origin: 'http://localhost',
    enforce: false,
  },
  {
    createdChannel: 'mobile',
    authorization: 'Bearer app-access-token',
    origin: '',
    enforce: true,
  },
])('requires a home address for pickup booking ($createdChannel, "$authorization", enforcement $enforce)', async ({
  createdChannel,
  authorization,
  origin,
  enforce,
}) => {
  if (enforce) vi.stubEnv('OXYGEN_ENFORCE_BOOKING_HOME_ADDRESS', 'true');
  const from = vi.fn();
  const row = (data: object) => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    return query;
  };
  from
    .mockReturnValueOnce(
      row({
        created_channel: createdChannel,
        order_id: 'order',
        merchant_id: 'merchant',
        customer_id: 'customer',
      })
    )
    .mockReturnValueOnce(row({ delivery_method: 'pickup_station' }));
  m.auth.mockResolvedValue({ user: { id: 'customer' }, supabase: { from } });
  m.connect.mockReturnValue({ worker: vi.fn(), provider: {} });
  const headers = new Headers({ 'content-type': 'application/json' });
  if (authorization) headers.set('authorization', authorization);
  if (origin) headers.set('origin', origin);
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'book', equityPercentage: 25, tenure: 3 },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    dispatchState: 'not_dispatched',
    error: expect.stringMatching(/confirm your home address/i),
  });
  expect(m.perform).not.toHaveBeenCalled();
});

it('keeps native plan booking and queued recovery compatible with a web-created application', async () => {
  const from = vi.fn();
  m.auth.mockResolvedValue({ user: { id: 'customer' }, supabase: { from } });
  m.connect.mockReturnValue({ worker: vi.fn(), provider: {} });
  m.perform.mockResolvedValue({ stage: 'booked', state: {} });
  const command = { action: 'book', equityPercentage: 25, tenure: 3 };
  const submission = {
    workflowId: '60000000-0000-4000-8000-000000000001',
    idempotencyKey: '60000000-0000-4000-8000-000000000002',
    version: 1,
    command,
  };
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer app-access-token',
      },
      body: JSON.stringify(submission),
    })
  );
  expect(response.status).toBe(200);
  expect(from).not.toHaveBeenCalled();
  expect(m.perform.mock.calls[0]?.[5]).toEqual(submission);
});

it('returns HTTP 409 OXYGEN_EXISTING_BVN with safe copy when selfie_link fails for existing BVN', async () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
    m.connect.mockReturnValue({
      worker: vi.fn(),
      provider: {},
      partnerReference: 'partner',
      hosts: new Set(),
    });
    m.perform.mockRejectedValue(
      new OxygenProviderFailure('rejected', 'OXYGEN_EXISTING_BVN')
    );
    const response = await POST(
      new NextRequest(
        'http://localhost/api/payments/oxygen/workflows/actions',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowId: '60000000-0000-4000-8000-000000000001',
            version: 1,
            idempotencyKey: '60000000-0000-4000-8000-000000000002',
            command: { action: 'selfie_link' },
          }),
        }
      )
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe('OXYGEN_EXISTING_BVN');
    expect(String(body.error).toLowerCase()).toContain(
      'another payment method'
    );
    expect(String(body.error)).not.toMatch(/BVN already exists/i);
    expect(body).not.toHaveProperty('dispatchState');
    expect(errorSpy).toHaveBeenCalledTimes(1);
  } finally {
    errorSpy.mockRestore();
  }
});

it('returns HTTP 409 OXYGEN_EXISTING_BVN with dispatchState not_dispatched when blocked in preflight', async () => {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
    m.connect.mockReturnValue({
      worker: vi.fn(),
      provider: {},
      partnerReference: 'partner',
      hosts: new Set(),
    });
    m.perform.mockRejectedValue(new OxygenExistingBvnPreflightError());
    const response = await POST(
      new NextRequest(
        'http://localhost/api/payments/oxygen/workflows/actions',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowId: '60000000-0000-4000-8000-000000000001',
            version: 1,
            idempotencyKey: '60000000-0000-4000-8000-000000000002',
            command: { action: 'selfie_link' },
          }),
        }
      )
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'OXYGEN_EXISTING_BVN',
      dispatchState: 'not_dispatched',
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  } finally {
    errorSpy.mockRestore();
  }
});
