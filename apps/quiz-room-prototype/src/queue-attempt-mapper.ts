import type { QuizAttemptBundle } from './contracts';

export interface PostgresAttemptRowPayload {
  attempt_id: string;
  admission_id: string;
  customer_id: string;
  device_hash?: string;
  attempt_number: number;
  integrity_tier: string;
  leaderboard_username: string;
  rules_version: string;
  terms_accepted_at: string;
  app_version: string;
  platform: string;
  start_request_id: string;
  started_at: string;
  submitted_at: string;
  close_reason: string;
  bundle_checksum_sha256: string;
  answers: readonly {
    slot_id: string;
    variant_id: string;
    position: number;
    option_order: readonly string[];
    issued_at: string;
    received_at: string;
    raw_answer: string | null;
    selected_answer_hash: string | null;
    answered_in_ms: number;
    timeout: boolean;
  }[];
}

export function toPostgresAttemptPayload(
  bundle: QuizAttemptBundle
): PostgresAttemptRowPayload {
  return {
    attempt_id: bundle.attemptId,
    admission_id: bundle.admissionId,
    customer_id: bundle.customerId,
    ...(bundle.deviceHash ? { device_hash: bundle.deviceHash } : {}),
    attempt_number: bundle.attemptNumber,
    integrity_tier: bundle.integrityTier,
    leaderboard_username: bundle.leaderboardUsername,
    rules_version: bundle.rulesVersion,
    terms_accepted_at: new Date(bundle.startedAtMs).toISOString(),
    app_version: bundle.appVersion,
    platform: bundle.platform,
    start_request_id: bundle.startRequestId,
    started_at: new Date(bundle.startedAtMs).toISOString(),
    submitted_at: new Date(bundle.submittedAtMs).toISOString(),
    close_reason: bundle.closeReason,
    bundle_checksum_sha256: bundle.bundleChecksumSha256,
    answers: bundle.answers.map((ans) => ({
      slot_id: ans.slotId,
      variant_id: ans.variantId,
      position: ans.position,
      option_order: ans.optionOrder,
      issued_at: new Date(ans.issuedAtMs).toISOString(),
      received_at: new Date(ans.receivedAtMs).toISOString(),
      raw_answer: ans.rawAnswer,
      selected_answer_hash: ans.selectedAnswerHash,
      answered_in_ms: ans.answeredInMs,
      timeout: ans.timeout,
    })),
  };
}
