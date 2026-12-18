import { expect, it } from 'vitest';
import type { QuizEventConfig } from './contracts';
import { usesEdgeAdmissions } from './uses-edge-admissions';

const config: QuizEventConfig = {
  contractVersion: 2,
  questionCount: 1,
  timePerQuestionSeconds: 5,
  slots: [],
  eventId: 'event',
  merchantId: 'merchant',
  mode: 'live',
  rulesVersion: 'rules',
  startsAtMs: 10,
  endsAtMs: 20,
  maxAttempts: 1,
  status: 'active',
  admissionSettlementVersion: 'v2_edge_manifest',
  edgeAdmissionEnabled: true,
  expectedRoomIds: ['room'],
  deviceCap: 1,
  maxEntrants: 20,
};

it('requires a live v2 event with an explicit admission cutover', () => {
  expect(usesEdgeAdmissions(config)).toBe(true);
  expect(usesEdgeAdmissions({ ...config, mode: 'test' })).toBe(false);
  expect(usesEdgeAdmissions({ ...config, edgeAdmissionEnabled: false })).toBe(
    false
  );
  expect(
    usesEdgeAdmissions({
      ...config,
      admissionSettlementVersion: 'v1_pg_admissions',
    })
  ).toBe(false);
});
