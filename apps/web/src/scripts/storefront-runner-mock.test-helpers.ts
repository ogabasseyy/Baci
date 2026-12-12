import { vi } from 'vitest';
import type { processAiStorefrontJobs } from './process-ai-storefront-jobs';

interface RunnerSupabaseMockOptions {
  queryError?: Error;
  claimError?: Error;
  completeError?: Error;
  completeLostLease?: boolean;
  failError?: Error;
  failLostLease?: boolean;
  initialAttempts?: number;
  initialError?: string | null;
  privateSnapshot?: unknown;
  legacy?: boolean;
  initialStatus?: 'pending' | 'processing';
}

export function createRunnerSupabaseMock(options: RunnerSupabaseMockOptions = {}) {
  const updates: unknown[] = [];
  const limits: number[] = [];
  const selectedEqCalls: unknown[][] = [];
  const updateEqCalls: unknown[][] = [];
  const updateLteCalls: unknown[][] = [];
  const updateOrCalls: unknown[][] = [];
  let updateCount = 0;
  const job = {
    id: 'job-1',
    merchant_id: 'merchant-1',
    input: {
      pageSlug: 'home',
      businessName: 'Bassey Phones',
      businessType: 'electronics',
      brandColors: null,
      createdPageConfigUpdatedAt: null,
      ...(options.legacy ? {} : { starterConfig: options.privateSnapshot ?? {content:[],root:{},zones:{}} }),
    },
    attempts: options.initialAttempts ?? 0,
    max_attempts: 3,
    created_at: '2026-04-28T10:00:00.000Z',
    error: options.initialError ?? null,
    metadata: {},
    status: options.initialStatus ?? 'pending',
  };

  const supabase = {
    limits,
    updates,
    selectedEqCalls,
    updateEqCalls,
    updateLteCalls,
    updateOrCalls,
    from: vi.fn((table: string) => {
      if (table !== 'ai_jobs') throw new Error(`Unexpected table ${table}`);

      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn(function eq(this: unknown, ...args: unknown[]) {
          selectedEqCalls.push(args);
          return this;
        }),
        or: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn((limit: number) => {
          limits.push(limit);
          return {
            returns: vi.fn().mockResolvedValue({
              data: options.queryError ? null : [job],
              error: options.queryError ?? null,
            }),
          };
        }),
        update: vi.fn((payload: unknown) => {
          updates.push(payload);
          updateCount += 1;
          const isClaimUpdate = updateCount === 1;
          const isFailureUpdate =
            typeof payload === 'object' &&
            payload !== null &&
            'error' in payload &&
            (!('status' in payload) || payload.status !== 'completed');
          const updateError = isClaimUpdate
            ? options.claimError
            : isFailureUpdate
              ? options.failError
              : options.completeError;
          const lostLease = isClaimUpdate
            ? false
            : isFailureUpdate
              ? options.failLostLease
              : options.completeLostLease;
          const returnedJob =
            isClaimUpdate &&
            typeof payload === 'object' &&
            payload !== null &&
            'attempts' in payload
              ? { ...job, attempts: (payload as { attempts: number }).attempts }
              : job;
          return {
            eq: vi.fn(function eq(this: unknown, ...args: unknown[]) {
              updateEqCalls.push(args);
              return this;
            }),
            lte: vi.fn(function lte(this: unknown, ...args: unknown[]) {
              updateLteCalls.push(args);
              return this;
            }),
            or: vi.fn(function or(this: unknown, ...args: unknown[]) {
              updateOrCalls.push(args);
              return this;
            }),
            select: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: updateError || lostLease ? null : returnedJob,
              error: updateError ?? null,
            }),
          };
        }),
      };
    }),
  };

  return supabase as typeof supabase &
    Parameters<typeof processAiStorefrontJobs>[0]['supabase'];
}
