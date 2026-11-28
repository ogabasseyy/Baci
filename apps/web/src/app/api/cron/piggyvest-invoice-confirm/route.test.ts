import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  secret: vi.fn(),
  confirm: vi.fn(),
  client: vi.fn(),
  after: vi.fn(),
}));
vi.mock('next/server', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, after: mocks.after };
});
vi.mock('@/env', () => ({ getCronSecret: () => mocks.secret() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.client,
}));
vi.mock('@/lib/piggyvest/order-account-confirm', () => ({
  confirmReceivedPiggyvestOrderPayments: mocks.confirm,
}));

import { GET } from './route';

const call = (secret?: string) =>
  GET(
    new NextRequest('https://example.test/api/cron/piggyvest-invoice-confirm', {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    })
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.secret.mockReturnValue('s3cret-value-for-cron');
  mocks.client.mockReturnValue({ tag: 'service' });
  mocks.confirm.mockResolvedValue({ confirmed: 2, failed: 0, reviewed: 1 });
});

describe('GET /api/cron/piggyvest-invoice-confirm', () => {
  it('returns 500 when CRON_SECRET is not configured', async () => {
    mocks.secret.mockReturnValue(undefined);
    expect((await call('x')).status).toBe(500);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it('returns 401 without a valid secret and does no work', async () => {
    expect((await call()).status).toBe(401);
    expect((await call('wrong-secret-value-123456')).status).toBe(401);
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('confirms with a deadline and returns counts only', async () => {
    const response = await call('s3cret-value-for-cron');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ confirmed: 2, failed: 0, reviewed: 1 });
    const args = mocks.confirm.mock.calls[0][0];
    expect(mocks.client).toHaveBeenCalledWith('event-pipeline');
    expect(args.supabase).toEqual({ tag: 'service' });
    expect(args.deadlineMs).toBeGreaterThan(Date.now());
    args.scheduleAfter(async () => {});
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it('fails the run when any item failed, still counts only', async () => {
    mocks.confirm.mockResolvedValue({ confirmed: 0, failed: 1, reviewed: 0 });
    const response = await call('s3cret-value-for-cron');
    expect(response.status).toBe(500);
    expect(Object.keys(await response.json()).sort()).toEqual([
      'confirmed',
      'failed',
      'reviewed',
    ]);
  });

  it('returns a generic 500 when the pass throws', async () => {
    mocks.confirm.mockRejectedValue(
      new Error('PIGGYVEST_ORDER_CONFIRM_QUERY_FAILED')
    );
    const response = await call('s3cret-value-for-cron');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Cron job failed' });
  });
});
