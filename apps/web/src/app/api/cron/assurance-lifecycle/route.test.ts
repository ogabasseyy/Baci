import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const mockCreateServiceClient = vi.fn();
const mockRunSweep = vi.fn();

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => mockCreateServiceClient(),
}));

vi.mock('@/services/assurance-lifecycle-cron', () => ({
  runAssuranceLifecycleSweep: (...args: unknown[]) => mockRunSweep(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('GET /api/cron/assurance-lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    mockCreateServiceClient.mockReturnValue({ from: vi.fn() });
    mockRunSweep.mockResolvedValue({
      claimsUpdated: 1,
      policiesExpired: 0,
      merchantsScanned: 1,
      activationRemindersSent: 2,
      inspectionRemindersSent: 1,
      expiryRemindersSent: 1,
    });
  });

  it('rejects requests without valid CRON_SECRET', async () => {
    const res = await GET(
      new Request('https://usebaci.com/api/cron/assurance-lifecycle')
    );
    expect(res.status).toBe(401);
  });

  it('executes lifecycle sweep and returns numeric summary when authorized', async () => {
    const res = await GET(
      new Request('https://usebaci.com/api/cron/assurance-lifecycle', {
        headers: { Authorization: 'Bearer test-cron-secret' },
      })
    );
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.summary.activationRemindersSent).toBe(2);
    expect(mockRunSweep).toHaveBeenCalledTimes(1);
  });
});
