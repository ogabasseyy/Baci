import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_CONCURRENT_TRANSFORMS } from './config.mjs';
import {
  acquireTransformSlot,
  MAX_PENDING_QUEUE_WAVES,
  MAX_PENDING_TRANSFORMS,
} from './transform-slot-queue.mjs';

test('acquireTransformSlot evicts timed-out queued waiters with 504 and preserves slot capacity', async () => {
  assert.equal(
    MAX_PENDING_TRANSFORMS,
    MAX_CONCURRENT_TRANSFORMS * MAX_PENDING_QUEUE_WAVES
  );

  const activeReleases = [];
  for (let i = 0; i < MAX_CONCURRENT_TRANSFORMS; i += 1) {
    activeReleases.push(await acquireTransformSlot(1000));
  }

  await assert.rejects(
    acquireTransformSlot(15),
    (error) =>
      error?.statusCode === 504 &&
      error?.message === 'Image transform queue wait timed out after 15ms'
  );

  // A subsequent waiter with adequate budget still acquires cleanly once an active slot releases.
  const nextWaiter = acquireTransformSlot(1000);
  activeReleases.shift()();
  const nextRelease = await nextWaiter;
  nextRelease();

  while (activeReleases.length > 0) {
    activeReleases.shift()();
  }
});
