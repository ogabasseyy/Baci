import { describe, expect, it } from 'vitest';
import type { QuizAttemptBundle } from './contracts';
import { toPostgresAttemptPayload } from './queue-attempt-mapper';

const BASE_BUNDLE: QuizAttemptBundle = {
  attemptId: '11111111-1111-4111-8111-111111111111',
  admissionId: '22222222-2222-4222-8222-222222222222',
  eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  merchantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  roomId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:room-0000',
  userId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  customerId: '33333333-3333-4333-8333-333333333333',
  deviceHash: 'c'.repeat(64),
  attemptNumber: 1,
  integrityTier: 'device',
  leaderboardUsername: 'Runner',
  rulesVersion: 'live-v1',
  appVersion: '2.11.0',
  platform: 'android',
  startRequestId: '44444444-4444-4444-8444-444444444444',
  startedAtMs: 1_700_000_000_000,
  submittedAtMs: 1_700_000_060_000,
  closeReason: 'completed',
  score: 100,
  partIndex: 0,
  totalParts: 1,
  bundleChecksumSha256: 'a'.repeat(64),
  answers: [
    {
      slotId: '55555555-5555-4555-8555-555555555555',
      variantId: '66666666-6666-4666-8666-666666666666',
      questionId: '77777777-7777-4777-8777-777777777777',
      position: 0,
      optionOrder: ['A', 'B', 'C', 'D'],
      issuedAtMs: 1_700_000_001_000,
      receivedAtMs: 1_700_000_003_500,
      rawAnswer: 'A',
      selectedAnswerHash: 'b'.repeat(64),
      answeredInMs: 2_500,
      timeout: false,
      scoreDelta: 100,
    },
  ],
};

describe('toPostgresAttemptPayload', () => {
  it('includes device_hash and ISO timestamps when present', () => {
    const mapped = toPostgresAttemptPayload(BASE_BUNDLE);
    expect(mapped.device_hash).toBe('c'.repeat(64));
    expect(mapped.started_at).toBe('2023-11-14T22:13:20.000Z');
    expect(mapped.submitted_at).toBe('2023-11-14T22:14:20.000Z');
    expect(mapped.answers[0]?.issued_at).toBe('2023-11-14T22:13:21.000Z');
  });

  it('omits device_hash when empty on legacy bundles', () => {
    const mapped = toPostgresAttemptPayload({ ...BASE_BUNDLE, deviceHash: '' });
    expect('device_hash' in mapped).toBe(false);
  });
});
