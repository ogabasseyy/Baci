import { describe, expect, it, vi } from 'vitest';
import {
  buildEdgeOffloadDeps,
  runEdgeClaimRetentionAlarm,
} from './worker-edge-wiring';

describe('worker-edge-wiring', () => {
  it('builds edge offload deps and normalizes CSV App Check app IDs', () => {
    const getCoordinatorStub = vi.fn();
    const getResultShardStub = vi.fn();
    const readJsonBody = vi.fn();
    const jsonResponse = vi.fn();

    const deps = buildEdgeOffloadDeps(
      {
        QUIZ_INTERNAL_COORDINATOR_SECRET: 'coord-secret',
        QUIZ_DEVICE_HASH_PEPPER: 'pepper',
        SUPABASE_URL: 'https://supa.test',
        SUPABASE_ANON_KEY: 'anon',
        QUIZ_TICKET_SECRET: 'ticket-secret',
        QUIZ_PHASE: 'production',
        QUIZ_PRODUCTION_APPROVED: 'true',
        QUIZ_APP_ATTESTATION: 'enforce',
        QUIZ_APP_CHECK_PROJECT_NUMBER: '123456',
        QUIZ_APP_CHECK_APP_IDS: ' app-1 , , app-2 ',
      },
      { getCoordinatorStub, getResultShardStub, readJsonBody, jsonResponse }
    );

    expect(deps.coordinatorSecret).toBe('coord-secret');
    expect(deps.deviceHashPepper).toBe('pepper');
    expect(deps.supabaseUrl).toBe('https://supa.test');
    expect(deps.supabaseAnonKey).toBe('anon');
    expect(deps.ticketSecret).toBe('ticket-secret');
    expect(deps.quizPhase).toBe('production');
    expect(deps.quizProductionApproved).toBe('true');
    expect(deps.quizAppAttestationMode).toBe('enforce');
    expect(deps.firebaseAppCheckProjectNumber).toBe('123456');
    expect(deps.firebaseAppCheckAllowedAppIds).toEqual(['app-1', 'app-2']);
  });

  it('deletes all storage when edge_claim_retention_at has elapsed', async () => {
    const deleteAll = vi.fn().mockResolvedValue(undefined);
    const storage = {
      get: vi.fn().mockResolvedValue(1_000),
      deleteAll,
    };

    expect(await runEdgeClaimRetentionAlarm(storage, 1_000)).toBe(true);
    expect(deleteAll).toHaveBeenCalledTimes(1);
  });

  it('does not delete storage before expiry or when retention key is absent', async () => {
    const deleteAll = vi.fn().mockResolvedValue(undefined);
    const futureStorage = {
      get: vi.fn().mockResolvedValue(2_000),
      deleteAll,
    };
    const emptyStorage = {
      get: vi.fn().mockResolvedValue(undefined),
      deleteAll,
    };

    expect(await runEdgeClaimRetentionAlarm(futureStorage, 1_999)).toBe(false);
    expect(await runEdgeClaimRetentionAlarm(emptyStorage, 5_000)).toBe(false);
    expect(deleteAll).not.toHaveBeenCalled();
  });
});
