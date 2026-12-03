import { test } from 'node:test';
import { exerciseBroker } from './server.test-support.ts';

test(
  'dedicated pilot advertises issuer identification and binds PKCE, consent and refresh to one existing store',
  {
    timeout: 90000,
  },
  () => exerciseBroker(true)
);
