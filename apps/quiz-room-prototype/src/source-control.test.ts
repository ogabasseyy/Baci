import { expect, it, vi } from 'vitest';
import { assertAdmissionEligible } from './assert-admission-eligible';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('refreshes authorization only from a newer upstream observation, including when the local heartbeat is newer', () => {
  const storage = new NodeSqliteAdapter();
  try {
    const coordinator = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom: vi.fn() },
    });
    const eventId = 'event';
    const subject = { eventId, customerId: 'customer', userId: 'user' };
    const base = {
      ...createEmptyControlState(1000),
      blockedCustomerKeys: ['event:manual'],
    };
    coordinator.setControlState(eventId, base);
    const first = {
      confirmedAtMs: 1000,
      cancelled: false,
      admissionClosed: false,
      admissionAgeBlockedCustomerIds: [],
      admissionEmailRevisionByCustomer: {},
      revokedTesterKeys: [],
      blockedCustomerKeys: [],
      deletedCustomerIds: [],
      disqualifiedAttemptIds: [],
      suppressedAttemptIds: [],
    };
    coordinator.recordSourceControl(eventId, first);
    coordinator.refreshControlStateFreshness(eventId, 5000);
    coordinator.recordSourceControl(eventId, {
      ...first,
      confirmedAtMs: 4000,
      blockedCustomerKeys: ['event:customer'],
      admissionAgeBlockedCustomerIds: ['another-customer'],
    });
    coordinator.recordSourceControl(eventId, first);
    const fresh = coordinator.getControlState(eventId);
    expect(fresh?.blockedCustomerKeys).toEqual([
      'event:manual',
      'event:customer',
    ]);
    expect(fresh?.admissionAgeBlockedCustomerIds).toEqual(['another-customer']);
    expect(() => assertAdmissionEligible(fresh, subject, 5000)).toThrow(
      'Admission unavailable'
    );
    coordinator.refreshControlStateFreshness(eventId, 65000);
    expect(() =>
      assertAdmissionEligible(
        coordinator.getControlState(eventId),
        subject,
        65000
      )
    ).toThrow('stale');
  } finally {
    storage.close();
  }
});
