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
