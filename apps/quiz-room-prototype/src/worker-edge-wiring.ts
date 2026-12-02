import type { EdgeOffloadRouteDeps } from './edge-offload-routes';

export interface EdgeOffloadWorkerEnv {
  QUIZ_INTERNAL_COORDINATOR_SECRET?: string;
  QUIZ_DEVICE_HASH_PEPPER?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  QUIZ_TICKET_SECRET?: string;
  QUIZ_PHASE?: string;
  QUIZ_PRODUCTION_APPROVED?: string;
  QUIZ_APP_ATTESTATION?: string;
  QUIZ_APP_CHECK_PROJECT_NUMBER?: string;
  QUIZ_APP_CHECK_APP_IDS?: string;
}

export interface EdgeClaimRetentionStorageLike {
  get<T>(key: string): Promise<T | undefined>;
  deleteAll(): Promise<void>;
}

export function buildEdgeOffloadDeps(
  env: EdgeOffloadWorkerEnv,
  base: Pick<
    EdgeOffloadRouteDeps,
    | 'getCoordinatorStub'
    | 'getResultShardStub'
    | 'readJsonBody'
    | 'jsonResponse'
  >
): EdgeOffloadRouteDeps {
  return {
    ...base,
    coordinatorSecret: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
    deviceHashPepper: env.QUIZ_DEVICE_HASH_PEPPER,
    supabaseUrl: env.SUPABASE_URL,
    supabaseAnonKey: env.SUPABASE_ANON_KEY,
    ticketSecret: env.QUIZ_TICKET_SECRET,
    quizPhase: env.QUIZ_PHASE,
    quizProductionApproved: env.QUIZ_PRODUCTION_APPROVED,
    quizAppAttestationMode: env.QUIZ_APP_ATTESTATION,
    firebaseAppCheckProjectNumber: env.QUIZ_APP_CHECK_PROJECT_NUMBER,
    firebaseAppCheckAllowedAppIds: (env.QUIZ_APP_CHECK_APP_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  };
}

/**
 * Purges an expired sharded edge-claim Durable Object when its retention alarm fires.
 * Returns `true` when storage was deleted so the caller can skip normal event alarm work.
 */
export async function runEdgeClaimRetentionAlarm(
  storage: EdgeClaimRetentionStorageLike,
  nowMs: number
): Promise<boolean> {
  const claimRetentionAt = await storage.get<number>('edge_claim_retention_at');
  if (claimRetentionAt !== undefined && nowMs >= claimRetentionAt) {
    await storage.deleteAll();
    return true;
  }
  return false;
}
