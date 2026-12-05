export interface QuizControlStateSnapshot {
  version: number;
  sourceConfirmedAtMs?: number;
  admissionAgeBlockedCustomerIds?: readonly string[];
  admissionEmailRevisionByCustomer?: Readonly<Record<string, number>>;
  sourceControlRequired?: boolean;
  admissionClosed?: boolean;
  privacyRevision?: number;
  archiveModeration?: {
    eventId: string;
    revision: number;
    blockedAttemptIds: readonly string[];
    blockedCustomerIds: readonly string[];
  };
  updatedAtMs: number;
  cancelledEvents: Readonly<
    Record<string, { cancelledAtMs: number; reason?: string }>
  >;
  blockedAttemptIds: readonly string[];
  blockedCustomerKeys: readonly string[];
  revokedTesterKeys: readonly string[];
  disqualifiedAttemptIds: readonly string[];
  suppressedAttemptIds: readonly string[];
  deletedCustomerIds: readonly string[];
  publishedEvents: Readonly<
    Record<
      string,
      {
        publishedAtMs: number;
        eventStatus: 'completed' | 'cancelled';
        manifestChecksumSha256?: string;
        publicationVersion?: string;
      }
    >
  >;
}

export interface QuizLiveRankSubmission {
  eventId: string;
  merchantId: string;
  attemptId: string;
  customerId: string;
  userId: string;
  leaderboardUsername: string;
  score: number;
  elapsedMs: number;
  submittedAtMs: number;
  attemptStatus: 'submitted' | 'scored';
}

export interface QuizLeaderboardApiEntry {
  displayName: string;
  isCurrentCustomer: boolean;
  rank: number;
  score: number;
  status: string;
  submittedAt: string | null;
  totalTimeSeconds: number | null;
}

export interface QuizLeaderboardApiResponse {
  currentPlayer: QuizLeaderboardApiEntry | null;
  entries: readonly QuizLeaderboardApiEntry[];
  participantCount: number | null;
  status: 'published' | 'live' | 'live_hidden' | 'unavailable';
}

export interface QuizPrizeClaim {
  awardId: string;
  cartPath: string;
  condition: 'new' | 'used' | 'open_box' | 'refurbished' | null;
  productId: string;
  variantId: string | null;
  voucherToken: string;
}

export interface QuizResultClaim {
  expiresAt: string;
  token: string;
}

export type QuizAttemptResultResponse =
  | {
      attemptId: string;
      availability: 'final';
      availableAt: string;
      score: number;
      rank: number;
      totalQuestions: number;
      claim?: QuizResultClaim;
      prizeClaim?: QuizPrizeClaim;
    }
  | {
      attemptId: string;
      availability: 'pending';
      availableAt: string | null;
    }
  | {
      attemptId: string;
      availability: 'unavailable';
      reason?: 'event_cancelled' | 'not_found' | 'tester_revoked';
    };

export interface QuizPrivateResultRecord {
  eventId: string;
  merchantId: string;
  attemptId: string;
  userId: string;
  customerId: string;
  leaderboardUsername: string;
  rank: number;
  score: number;
  totalQuestions: number;
  attemptStatus: 'submitted' | 'scored';
  submittedAtMs: number;
  totalTimeSeconds: number;
  hasAward: boolean;
  retentionExpiresAtMs: number;
}

export interface QuizErrorResponse {
  error: string;
  code: string;
}

export class QuizRoomError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'QuizRoomError';
    this.code = code;
    this.status = status;
  }
}
