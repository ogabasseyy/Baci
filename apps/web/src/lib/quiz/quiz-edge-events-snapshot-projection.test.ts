import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMerchantSnapshotPayload,
  extractSnapshotEventEdgeMeta,
  isLiveEventRegulatoryReady,
  projectRowToPublicV2Event,
  readSnapshotGuardPolicy,
  type SnapshotQuizEventRow,
} from './quiz-edge-events-snapshot-projection';

const BASE_ROW: SnapshotQuizEventRow = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Friday Trivia',
  mode: 'live',
  status: 'active',
  backend_mode: 'edge_rooms',
  expected_room_count: 8,
  compliance_verified: true,
  regulatory_basis: 'free_skill_competition',
  regulatory_jurisdiction: 'NG-LA',
  regulatory_evidence_ref: 'REF-12345',
  created_at: '2026-12-04T09:00:00.000Z',
  starts_at: '2026-12-01T09:00:00.000Z',
  ends_at: '2026-12-01T09:04:00.000Z',
  live_window_seconds: 240,
  max_attempts: 1,
  maximum_play_seconds: 150,
  question_count: 10,
  results_published_at: null,
  rules_version: 'v2',
  time_per_question_seconds: 15,
  time_zone: 'Africa/Lagos',
  settings: {
    prize_name: 'iPhone 17',
    prize_product_id: '22222222-2222-4222-8222-222222222222',
    prize_product_name: 'iPhone 17',
    prize_product_condition: 'new',
    prize_product_image_url: 'https://cdn.example.com/p.png',
    prize_variant_id: null,
    edge_check_in_ready: true,
  },
};

describe('quiz-edge-events-snapshot-projection', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('enforces regulatory readiness before projecting live events', () => {
    expect(isLiveEventRegulatoryReady(BASE_ROW)).toBe(true);
    expect(
      isLiveEventRegulatoryReady({ ...BASE_ROW, compliance_verified: false })
    ).toBe(false);
    expect(isLiveEventRegulatoryReady({ ...BASE_ROW, mode: 'test' })).toBe(
      false
    );
    expect(
      isLiveEventRegulatoryReady({ ...BASE_ROW, regulatory_basis: 'invalid' })
    ).toBe(false);
  });

  it('projects valid v2 events and transitions ended unpublished events to finalizing', () => {
    const active = projectRowToPublicV2Event(
      BASE_ROW,
      Date.parse('2026-12-01T09:02:00.000Z')
    );
    expect(active).not.toBeNull();
    expect(active?.status).toBe('active');
    expect(active?.prizeName).toBe('iPhone 17');

    const finalizing = projectRowToPublicV2Event(
      BASE_ROW,
      Date.parse('2026-12-01T09:16:00.000Z')
    );
    expect(finalizing?.status).toBe('finalizing');

    expect(
      projectRowToPublicV2Event(
        { ...BASE_ROW, compliance_verified: false },
        Date.parse('2026-12-01T09:05:00.000Z')
      )
    ).toBeNull();
  });

  it('reads guard policy from env and fails closed on invalid env values', () => {
    vi.stubEnv('QUIZ_PHASE', 'production');
    vi.stubEnv('QUIZ_PRODUCTION_APPROVED', 'true');
    vi.stubEnv('QUIZ_APP_ATTESTATION', 'monitor');
    expect(readSnapshotGuardPolicy()).toEqual({
      phase: 'production',
      productionApproved: true,
      appAttestationMode: 'monitor',
    });

    vi.stubEnv('QUIZ_APP_ATTESTATION', 'typo-mode');
    expect(readSnapshotGuardPolicy()).toEqual({
      phase: 'production',
      productionApproved: false,
      appAttestationMode: 'enforce',
    });
  });

  it('extracts edge metadata with room-count validation and max_entrants normalization', () => {
    expect(extractSnapshotEventEdgeMeta(BASE_ROW)).toEqual({
      expectedRoomCount: 8,
      maxEntrants: null,
      prizeApproved: true,
      edgeCheckInReady: true,
    });
    expect(
      extractSnapshotEventEdgeMeta({
        ...BASE_ROW,
        settings: { ...BASE_ROW.settings, edge_check_in_ready: false },
      })
    ).toEqual({
      expectedRoomCount: 8,
      maxEntrants: null,
      prizeApproved: true,
      edgeCheckInReady: false,
    });
    expect(
      extractSnapshotEventEdgeMeta({
        ...BASE_ROW,
        settings: { ...BASE_ROW.settings, max_entrants: ' 2500 ' },
      })
    ).toEqual({
      expectedRoomCount: 8,
      maxEntrants: 2500,
      prizeApproved: true,
      edgeCheckInReady: true,
    });
    expect(
      extractSnapshotEventEdgeMeta({
        ...BASE_ROW,
        settings: { ...BASE_ROW.settings, max_entrants: 500 },
        compliance_verified: false,
      })
    ).toEqual({
      expectedRoomCount: 8,
      maxEntrants: 500,
      prizeApproved: false,
      edgeCheckInReady: true,
    });
    // Invalid room counts, non-live, or non-edge modes return null
    expect(
      extractSnapshotEventEdgeMeta({ ...BASE_ROW, expected_room_count: 0 })
    ).toBeNull();
    expect(
      extractSnapshotEventEdgeMeta({ ...BASE_ROW, expected_room_count: 257 })
    ).toBeNull();
    expect(
      extractSnapshotEventEdgeMeta({ ...BASE_ROW, expected_room_count: 2.5 })
    ).toBeNull();
    expect(
      extractSnapshotEventEdgeMeta({ ...BASE_ROW, mode: 'test' })
    ).toBeNull();
    expect(
      extractSnapshotEventEdgeMeta({ ...BASE_ROW, backend_mode: 'postgres' })
    ).toBeNull();
  });

  it('assembles merchant snapshot payload with edge metadata, active test flags, and truncation', () => {
    const testRow: SnapshotQuizEventRow = {
      ...BASE_ROW,
      id: '33333333-3333-4333-8333-333333333333',
      mode: 'test',
      status: 'scheduled',
    };
    const nowMs = Date.parse('2026-12-01T09:01:00.000Z');
    const payload = buildMerchantSnapshotPayload({
      merchantId: '44444444-4444-4444-8444-444444444444',
      merchantSlug: 'ogabassey',
      allRows: [BASE_ROW, testRow],
      maxEvents: 10,
      nowMs,
    });
    expect(payload.merchantSlug).toBe('ogabassey');
    expect(payload.hasActiveTestEvents).toBe(true);
    expect(payload.events).toHaveLength(1);
    expect(payload.eventEdgeMeta[BASE_ROW.id]).toEqual({
      expectedRoomCount: 8,
      maxEntrants: null,
      prizeApproved: true,
      edgeCheckInReady: true,
    });
    expect(payload.eventEdgeMeta[testRow.id]).toBeUndefined();

    // Truncation sets hasActiveTestEvents = true so edge falls back safely
    const truncated = buildMerchantSnapshotPayload({
      merchantId: '44444444-4444-4444-8444-444444444444',
      merchantSlug: '   ',
      allRows: [
        BASE_ROW,
        { ...BASE_ROW, id: '55555555-5555-4555-8555-555555555555' },
      ],
      maxEvents: 1,
      nowMs,
    });
    expect(truncated.hasActiveTestEvents).toBe(true);
    expect('merchantSlug' in truncated).toBe(false);
    expect(truncated.events).toHaveLength(1);
  });
});
