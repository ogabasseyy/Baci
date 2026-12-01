import { describe, expect, it } from 'vitest';
import {
  isLiveEventRegulatoryReady,
  projectRowToPublicV2Event,
  type SnapshotQuizEventRow,
} from './quiz-edge-events-snapshot-projection';

const BASE_ROW: SnapshotQuizEventRow = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Friday Trivia',
  mode: 'live',
  status: 'active',
  backend_mode: 'edge_rooms',
  compliance_verified: true,
  regulatory_basis: 'free_skill_competition',
  regulatory_jurisdiction: 'NG-LA',
  regulatory_evidence_ref: 'REF-12345',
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
  },
};

describe('quiz-edge-events-snapshot-projection', () => {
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
});
