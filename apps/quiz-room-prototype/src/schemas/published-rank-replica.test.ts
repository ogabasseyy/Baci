import { expect, it } from 'vitest';
import {
  rankReplicaQuerySchema,
  rankReplicaRenewSchema,
  rankReplicaStageSchema,
} from './published-rank-replica';

it('requires a bounded event name and an exact positive version on staged parts', () => {
  expect(
    rankReplicaRenewSchema.safeParse({ eventId: 'a'.repeat(257) }).success
  ).toBe(false);
  expect(
    rankReplicaStageSchema.safeParse({
      eventId: 'e',
      key: 'part',
      version: 0,
      payload: '{}',
    }).success
  ).toBe(false);
  expect(
    rankReplicaStageSchema.safeParse({
      eventId: 'e',
      key: 'part',
      version: 1,
      payload: '{}',
    }).success
  ).toBe(true);
});

it('allows a versionless lookup only for the latest manifest', () => {
  expect(
    rankReplicaQuerySchema.safeParse({
      eventId: 'e',
      latest: true,
      key: 'manifest',
    }).success
  ).toBe(true);
  expect(
    rankReplicaQuerySchema.safeParse({
      eventId: 'e',
      latest: false,
      key: 'range:r1',
    }).success
  ).toBe(false);
});
