import { expect, it, vi } from 'vitest';
import { RoomAdmissionControlRefresh } from './admission-control-refresh';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';

it('shares stale control refreshes and uses the source observation as freshness', async () => {
  const refresh = new RoomAdmissionControlRefresh();
  const control = new QuizControlStateStore();
  const snapshot = {
    ...createEmptyControlState(100_000),
    sourceConfirmedAtMs: 100_000,

    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: {},
  };
  const fetchSnapshot = vi.fn().mockResolvedValue(Response.json(snapshot));

  const first = refresh.refresh(control, fetchSnapshot, 100_000);
  expect(refresh.refresh(control, fetchSnapshot, 100_001)).toBe(first);
  await first;

  expect(control.getSnapshot()).toEqual(snapshot);
  expect(refresh.refresh(control, fetchSnapshot, 97_000)).toBeUndefined();
  expect(refresh.refresh(control, fetchSnapshot, 129_999)).toBeUndefined();
  expect(fetchSnapshot).toHaveBeenCalledTimes(1);
});

it('retries unavailable control after the throttle without certifying freshness', async () => {
  const refresh = new RoomAdmissionControlRefresh();
  const control = new QuizControlStateStore();
  const fetchSnapshot = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 503 }));

  await refresh.refresh(control, fetchSnapshot, 100_000);
  expect(refresh.refresh(control, fetchSnapshot, 101_000)).toBeUndefined();
  await refresh.refresh(control, fetchSnapshot, 102_000);

  expect(control.getSnapshot().sourceConfirmedAtMs).toBeUndefined();
  expect(fetchSnapshot).toHaveBeenCalledTimes(2);
});
