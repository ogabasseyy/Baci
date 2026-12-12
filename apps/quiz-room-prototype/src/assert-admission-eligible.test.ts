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
    admissionEmailRevisionByCustomer: {},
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

it('accepts bounded source clock skew without certifying stale or impossible observations', () => {
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  const now = 100_000;
  const state = {
    ...createEmptyControlState(now),
    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: {},
  };
  expect(() =>
    assertAdmissionEligible(
      { ...state, sourceConfirmedAtMs: now + 5000 },
      subject,
      now
    )
  ).not.toThrow();
  expect(() =>
    assertAdmissionEligible(
      { ...state, sourceConfirmedAtMs: now + 5001 },
      subject,
      now
    )
  ).toThrow('stale');
  expect(() =>
    assertAdmissionEligible(
      { ...state, sourceConfirmedAtMs: now - 60001 },
      subject,
      now
    )
  ).toThrow('stale');
});

it('blocks admission only for an exact age marker with a complete fresh observation', () => {
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  const base = {
    ...createEmptyControlState(1_000),
    sourceConfirmedAtMs: 1_000,
    admissionEmailRevisionByCustomer: {},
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

it('requires a new signed pass after a newer email revision is observed for the customer', () => {
  const state = {
    ...createEmptyControlState(1_000),
    sourceConfirmedAtMs: 1_000,
    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: { customer: 12 },
  };
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  expect(() => assertAdmissionEligible(state, subject, 1_001)).toThrow(
    'Refresh your quiz player pass'
  );
  expect(() =>
    assertAdmissionEligible(
      state,
      { ...subject, emailIdentityRevision: 11 },
      1_001
    )
  ).toThrow('Refresh your quiz player pass');
  expect(() =>
    assertAdmissionEligible(
      state,
      { ...subject, emailIdentityRevision: 12 },
      1_001
    )
  ).not.toThrow();
  expect(() =>
    assertAdmissionEligible(
      state,
      { ...subject, customerId: 'different-customer' },
      1_001
    )
  ).not.toThrow();
  expect(state.blockedCustomerKeys).toEqual([]);
});
