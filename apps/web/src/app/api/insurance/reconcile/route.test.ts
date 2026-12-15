import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InsuranceActivationError } from '@/services/insurance-activation-prep';

const mockAuthenticate = vi.fn();
const mockCheckCsrf = vi.fn();
const mockReconcile = vi.fn();

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) => mockAuthenticate(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => mockCheckCsrf(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('@/services/insurance-activation-recovery', () => ({
  reconcileCustomerInsurancePolicy: (...args: unknown[]) =>
    mockReconcile(...args),
}));

import { POST } from './route';

describe('POST /api/insurance/reconcile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticate.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: { marker: true },
      error: null,
    });
    mockCheckCsrf.mockResolvedValue({ valid: true, response: null });
  });

  it('enforces authentication and CSRF before validating input', async () => {
    mockAuthenticate.mockResolvedValueOnce({
      user: null,
      supabase: null,
      error: 'Unauthorized',
    });

    const unauthRes = await POST(
      new NextRequest('https://usebaci.com/api/insurance/reconcile', {
        method: 'POST',
      })
    );
    expect(unauthRes.status).toBe(401);

    mockCheckCsrf.mockResolvedValueOnce({
      valid: false,
      response: NextResponse.json({ error: 'Invalid origin' }, { status: 403 }),
    });
    const csrfRes = await POST(
      new NextRequest('https://usebaci.com/api/insurance/reconcile', {
        method: 'POST',
      })
    );
    expect(csrfRes.status).toBe(403);
  });

  it('rejects non-UUID policyId payloads', async () => {
    const res = await POST(
      new NextRequest('https://usebaci.com/api/insurance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policyId: 'not-a-uuid' }),
      })
    );
    expect(res.status).toBe(400);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('reconciles a valid policy and maps InsuranceActivationError statuses', async () => {
    const policyId = '11111111-1111-4111-8111-111111111111';
    mockReconcile.mockResolvedValueOnce({
      policyId,
      status: 'active',
      policyNumber: 'MC-400',
      inspectionLink: null,
      claimLink: null,
      alreadyExisted: true,
    });

    const okRes = await POST(
      new NextRequest('https://usebaci.com/api/insurance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policyId }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      policyId,
      status: 'active',
      policyNumber: 'MC-400',
    });
    expect(mockReconcile).toHaveBeenCalledWith({
      supabase: { marker: true },
      policyId,
    });

    mockReconcile.mockRejectedValueOnce(
      new InsuranceActivationError('Policy not found', 404, 'POLICY_NOT_FOUND')
    );
    const errRes = await POST(
      new NextRequest('https://usebaci.com/api/insurance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ policyId }),
      })
    );
    expect(errRes.status).toBe(404);
    expect(await errRes.json()).toEqual({
      error: 'Policy not found',
      code: 'POLICY_NOT_FOUND',
    });
  });
});
