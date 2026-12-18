import { test } from 'node:test';
import { exerciseBroker } from './server.test-support.ts';

for (const callback of [
  'https://platform.muse.ai/oauth/credential-test/callback',
  'https://muse.ai/api/hatch/oauth/callback',
  'https://agent.meta.ai/api/hatch/oauth/callback',
]) {
  test(
    `Muse PKCE, consent, grant isolation and refresh at ${callback}`,
    { timeout: 90000 },
    () => exerciseBroker(true, false, callback)
  );
}
