import { test } from 'node:test';
import { exerciseBroker } from './server.test-support.ts';

test(
  'real broker redirects, path-scoped cookies, consent, token isolation and review-safe revocation',
  {
    timeout: 90000,
  },
  () => exerciseBroker(false)
);
