import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pilotLifecycle } from './lifecycle.ts';

test('shutdown releases in reverse order exactly once even if a closer fails', async () => {
  const log: string[] = [];
  const life = pilotLifecycle();
  life.add(() => {
    log.push('pool');
  });
  life.add(async () => {
    log.push('http');
    throw Error('private detail');
  });
  await Promise.all(
    [life.close(), life.close()].map((p) =>
      assert.rejects(p, /PILOT_CLOSE_FAILED/)
    )
  );
  assert.deepEqual(log, ['http', 'pool']);
});
