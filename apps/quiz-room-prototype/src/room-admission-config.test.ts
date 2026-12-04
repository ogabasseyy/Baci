import { expect, it } from 'vitest';
import type { QuizEventConfig } from './contracts';
import {
  getRoomAdmissionConfig,
  usesEdgeAdmissions,
} from './room-admission-config';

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

it('returns only the admission context for a pinned room', () => {
  expect(usesEdgeAdmissions(config)).toBe(true);
  expect(getRoomAdmissionConfig(config, 'room')).toEqual({
    eventId: 'event',
    merchantId: 'merchant',
    mode: 'live',
    rulesVersion: 'rules',
    startsAtMs: 10,
    endsAtMs: 20,
    maxAttempts: 1,
    status: 'active',
    deviceCap: 1,
    maxEntrants: 20,
  });
  expect(() => getRoomAdmissionConfig(config, 'unlisted')).toThrow(
    'Room unavailable for edge admissions'
  );
});

it('leaves legacy and test rooms outside live admission', () => {
  const legacy = {
    ...config,
    admissionSettlementVersion: 'v1_pg_admissions',
  } as const;
  expect(usesEdgeAdmissions(legacy)).toBe(false);
  expect(usesEdgeAdmissions({ ...config, edgeAdmissionEnabled: false })).toBe(
    false
  );
  expect(usesEdgeAdmissions({ ...config, mode: 'test' })).toBe(false);
  expect(() => getRoomAdmissionConfig(legacy, 'room')).toThrow(
    'Room unavailable for edge admissions'
  );
});
