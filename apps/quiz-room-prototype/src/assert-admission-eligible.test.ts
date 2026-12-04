import { expect, it, vi } from 'vitest';
import { assertAdmissionEligible } from './assert-admission-eligible';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('suspends admission after the source stops while the coordinator keeps refreshing', () => {
  const engine = new EventCoordinatorEngine({
    storage: new NodeSqliteAdapter(':memory:'),
    roomClient: { sealRoom: vi.fn() },
  });
  engine.setControlState('event', {
    ...createEmptyControlState(1000),
    sourceConfirmedAtMs: 1000,

    admissionAgeBlockedCustomerIds: [],
  });
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  expect(() =>
    assertAdmissionEligible(
      engine.refreshControlStateFreshness('event', 61000),
      subject,
      61000
    )
  ).not.toThrow();
  expect(() =>
    assertAdmissionEligible(
      engine.refreshControlStateFreshness('event', 61001),
      subject,
      61001
    )
  ).toThrow('source');
});

it('blocks admission only for an exact age marker with a complete fresh observation', () => {
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  const base = {
    ...createEmptyControlState(1_000),
    sourceConfirmedAtMs: 1_000,
  };
  expect(() => assertAdmissionEligible(base, subject, 1_001)).toThrow('stale');
  expect(() =>
    assertAdmissionEligible(
      { ...base, admissionAgeBlockedCustomerIds: ['another-customer'] },
      subject,
      1_001
    )
  ).not.toThrow();

  const corrected = { ...base, admissionAgeBlockedCustomerIds: ['customer'] };
  expect(() => assertAdmissionEligible(corrected, subject, 1_001)).toThrow(
    'Admission unavailable'
  );
  expect(corrected.blockedCustomerKeys).toEqual([]);
});
