import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  rate: vi.fn(),
  connect: vi.fn(),
  perform: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({ authenticateApiRequest: m.auth }));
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

import { OxygenActionExecutionError } from '@/lib/payments/oxygen/action-execution-error';
import { OxygenActionPreflightError } from '@/lib/payments/oxygen/action-preflight-error';
import { OxygenPaymentOriginUnverifiedError } from '@/lib/payments/oxygen/payment-origin-error';
import { maxDuration, POST } from './route';

it('budgets the complete payment confirmation and activation chain', () => {
  // Four provider calls may each require a cold login, plus persistence.
  expect(maxDuration).toBeGreaterThanOrEqual(4 * 2 * 30 + 60);
});

beforeEach(() => {
  vi.resetAllMocks();
  m.rate.mockReturnValue({ allowed: true });
  m.csrf.mockResolvedValue({ valid: true });
  m.auth.mockResolvedValue({ error: 'Unauthorized' });
});
it('does not touch runtime credentials for unauthenticated callers', async () => {
  const result = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      body: '{}',
    })
  );
  expect(result.status).toBe(401);
  expect(m.connect).not.toHaveBeenCalled();
});
it.each([
  [undefined, false],
  ['1', true],
])('only returns the new reason to supporting action clients (%s)', async (version, expected) => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    hosts: new Set(),
  });
  m.perform.mockResolvedValue({
    workflowId: '60000000-0000-4000-8000-000000000001',
    state: {
      eligibilityStatus: 'failed',
      eligibilityFailureReason: 'financial_details_mismatch',
    },
  });
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(version ? { 'x-oxygen-eligibility-reason': version } : {}),
      },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'refresh_eligibility' },
      }),
    })
  );
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.state.eligibilityFailureReason).toBe(
    expected ? 'financial_details_mismatch' : undefined
  );
});
it('explains a fenced existing payment without exposing database details', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.connect.mockReturnValue({
    worker: vi.fn(),
    provider: {},
    partnerReference: 'partner',
    hosts: new Set(),
  });
  m.perform.mockRejectedValue(new OxygenPaymentOriginUnverifiedError());
  const response = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'refresh_eligibility' },
      }),
    })
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: 'OXYGEN_PAYMENT_ORIGIN_UNVERIFIED',
    error:
      'We need to check your existing payment before continuing. Please contact support with your order number.',
  });
});
it('rejects activation as unsupported input', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  const result = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 0,
        command: { action: 'activate' },
      }),
      headers: { 'content-type': 'application/json' },
    })
  );
  expect(result.status).toBe(400);
  expect(m.connect).not.toHaveBeenCalled();
});

it('logs safe structured metadata when an action fails without leaking payloads', async () => {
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
      new OxygenActionExecutionError('Untrusted hosted link', {
        outcome: 'failed',
        errorKind: 'untrusted_hosted_link',
        operation: 'selfie_link',
        httpStatus: 200,
      })
    );
    const response = await POST(
      new NextRequest(
        'http://localhost/api/payments/oxygen/workflows/actions',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowId: '60000000-0000-4000-8000-000000000001',
            idempotencyKey: '60000000-0000-4000-8000-000000000002',
            version: 1,
            command: { action: 'selfie_link' },
          }),
        }
      )
    );
    expect(response.status).toBe(409);
    expect(errorSpy).toHaveBeenCalledWith('oxygen_workflow_action_failed', {
      action: 'selfie_link',
      workflowId: '60000000-0000-4000-8000-000000000001',
      errorKind: 'untrusted_hosted_link',
      outcome: 'failed',
      operation: 'selfie_link',
      httpStatus: 200,
    });
  } finally {
    errorSpy.mockRestore();
  }
});

it('logs preflight_rejected when preflight blocks an action', async () => {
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
      new OxygenActionPreflightError('Refresh required before continuing')
    );
    const response = await POST(
      new NextRequest(
        'http://localhost/api/payments/oxygen/workflows/actions',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowId: '60000000-0000-4000-8000-000000000001',
            idempotencyKey: '60000000-0000-4000-8000-000000000002',
            version: 1,
            command: { action: 'selfie_link' },
          }),
        }
      )
    );
    expect(response.status).toBe(409);
    expect(errorSpy).toHaveBeenCalledWith(
      'oxygen_workflow_action_preflight_rejected',
      {
        action: 'selfie_link',
        workflowId: '60000000-0000-4000-8000-000000000001',
        code: 'OXYGEN_ACTION_NOT_DISPATCHED',
      }
    );
  } finally {
    errorSpy.mockRestore();
  }
});

it('allows a multi-step checkout budget while keeping each operation limited', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.rate
    .mockReturnValueOnce({ allowed: true })
    .mockReturnValueOnce({ allowed: false });
  const result = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'refresh_kyc' },
      }),
    })
  );
  expect(result.status).toBe(429);
  expect(m.rate).toHaveBeenNthCalledWith(1, 'user', 'request', 30);
  expect(m.rate).toHaveBeenNthCalledWith(2, 'user', 'action:refresh_kyc', 6);
  expect(m.connect).not.toHaveBeenCalled();
});

it('keeps OTP resends at six attempts per minute', async () => {
  m.auth.mockResolvedValue({ user: { id: 'user' }, supabase: {} });
  m.rate
    .mockReturnValueOnce({ allowed: true })
    .mockReturnValueOnce({ allowed: false });
  const result = await POST(
    new NextRequest('http://localhost/api/payments/oxygen/workflows/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowId: '60000000-0000-4000-8000-000000000001',
        idempotencyKey: '60000000-0000-4000-8000-000000000002',
        version: 1,
        command: { action: 'resend_customer_otp' },
      }),
    })
  );
  expect(result.status).toBe(429);
  expect(m.rate).toHaveBeenLastCalledWith(
    'user',
    'action:resend_customer_otp',
    6
  );
  expect(m.connect).not.toHaveBeenCalled();
});
