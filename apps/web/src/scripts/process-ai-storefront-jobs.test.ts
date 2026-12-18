import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { processAiStorefrontJobs } from './process-ai-storefront-jobs';
import { createRunnerSupabaseMock } from './storefront-runner-mock.test-helpers';

const mocks = vi.hoisted(() => ({
  processStorefrontLayoutJob: vi.fn(),
}));

vi.mock('@/lib/ai-storefront/process-storefront-layout-job', () => ({
  processStorefrontLayoutJob: mocks.processStorefrontLayoutJob,
}));

vi.mock('@/env', () => ({
  getOllamaStorefrontModel: () => 'gemma4:e4b',
}));

describe('processAiStorefrontJobs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.processStorefrontLayoutJob.mockResolvedValue({
      generatedConfig: { content: [], root: { title: 'Home' }, zones: {} },
      applied: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('consumes both captured and pre-cutover jobs during deployment', async () => {
    const snapshot = { content: [], root: { title: 'Private' } };
    await processAiStorefrontJobs({ supabase: createRunnerSupabaseMock({ privateSnapshot: snapshot }), workerId: 'private-worker' });
    expect(mocks.processStorefrontLayoutJob).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ starterConfig: snapshot }) }));
    mocks.processStorefrontLayoutJob.mockClear();
    await processAiStorefrontJobs({ supabase: createRunnerSupabaseMock({ legacy: true }), workerId: 'private-worker' });
    expect(mocks.processStorefrontLayoutJob).toHaveBeenCalledTimes(1);
    expect(mocks.processStorefrontLayoutJob.mock.calls[0]?.[0].input).not.toHaveProperty('starterConfig');
  });

  it('claims only storefront generation jobs with the default batch size', async () => {
    const supabase = createRunnerSupabaseMock();

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.selectedEqCalls).toContainEqual([
      'type',
      'storefront_layout_generation',
    ]);
    expect(supabase.limits).toEqual([1]);
    expect(mocks.processStorefrontLayoutJob).toHaveBeenCalledTimes(1);
    expect(supabase.updates[0]).toEqual(
      expect.objectContaining({
        attempts: 1,
        status: 'processing',
        locked_by: 'worker-1',
        lease_expires_at: expect.any(String),
      })
    );
    expect(supabase.updates[1]).toEqual(
      expect.objectContaining({
        status: 'completed',
        locked_by: null,
        lease_expires_at: null,
      })
    );
  });

  it('claims pending jobs without a PostgREST OR filter on the update query', async () => {
    const supabase = createRunnerSupabaseMock();

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.updateEqCalls).toContainEqual(['id', 'job-1']);
    expect(supabase.updateEqCalls).toContainEqual(['status', 'pending']);
    expect(supabase.updateOrCalls).toEqual([]);
  });

  it('claims processing jobs only when their lease is expired', async () => {
    const supabase = createRunnerSupabaseMock({
      initialStatus: 'processing',
    });

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.updateEqCalls).toContainEqual(['id', 'job-1']);
    expect(supabase.updateEqCalls).toContainEqual(['status', 'processing']);
    expect(supabase.updateLteCalls).toEqual([
      ['lease_expires_at', expect.any(String)],
    ]);
    expect(supabase.updateOrCalls).toEqual([]);
  });

  it('clears stale retry fields when a previously failed job completes', async () => {
    const supabase = createRunnerSupabaseMock({
      initialAttempts: 1,
      initialError: 'Previous model validation failed',
    });

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.updates[1]).toEqual(
      expect.objectContaining({
        status: 'completed',
        error: null,
        next_run_at: expect.any(String),
      })
    );
  });

  it('allows operators to increase worker batch size', async () => {
    vi.stubEnv('STOREFRONT_AI_WORKER_BATCH_SIZE', '5');
    const supabase = createRunnerSupabaseMock();

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.limits).toEqual([5]);
  });

  it('retries failed jobs and records failure metadata', async () => {
    mocks.processStorefrontLayoutJob.mockRejectedValueOnce(
      new Error('Generated page config failed validation')
    );
    const supabase = createRunnerSupabaseMock();

    await processAiStorefrontJobs({
      supabase,
      now: new Date('2026-04-28T10:10:00.000Z'),
      workerId: 'worker-1',
    });

    expect(supabase.updates[1]).toEqual(
      expect.objectContaining({
        status: 'pending',
        attempts: 1,
        error: 'Generated page config failed validation',
        locked_by: null,
      })
    );
    expect(supabase.updates[1]).toEqual(
      expect.objectContaining({
        metadata: expect.objectContaining({
          validationOrGenerationError: 'Generated page config failed validation',
        }),
      })
    );
  });

  it('throws when the claim query returns an error', async () => {
    const supabase = createRunnerSupabaseMock({
      claimError: new Error('claim failed'),
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).rejects.toThrow('Failed to claim storefront job job-1: claim failed');
  });

  it('throws when the pending job query fails', async () => {
    const supabase = createRunnerSupabaseMock({
      queryError: new Error('query failed'),
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).rejects.toThrow('Failed to load storefront jobs: query failed');
  });

  it('continues the batch when completed-job persistence fails', async () => {
    const supabase = createRunnerSupabaseMock({
      completeError: new Error('update failed'),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected persistence logs.
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).resolves.toBe(0);
  });

  it('continues the batch when completed-job persistence loses the active lease', async () => {
    const supabase = createRunnerSupabaseMock({
      completeLostLease: true,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected persistence logs.
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).resolves.toBe(0);
  });

  it('continues the batch when failed-job persistence fails', async () => {
    mocks.processStorefrontLayoutJob.mockRejectedValueOnce(
      new Error('generation failed')
    );
    const supabase = createRunnerSupabaseMock({
      failError: new Error('failure update failed'),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected persistence logs.
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).resolves.toBe(0);
  });

  it('continues the batch when failed-job persistence loses the active lease', async () => {
    mocks.processStorefrontLayoutJob.mockRejectedValueOnce(
      new Error('generation failed')
    );
    const supabase = createRunnerSupabaseMock({
      failLostLease: true,
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      // Silence expected persistence logs.
    });

    await expect(
      processAiStorefrontJobs({
        supabase,
        now: new Date('2026-04-28T10:10:00.000Z'),
        workerId: 'worker-1',
      })
    ).resolves.toBe(0);
  });
});
