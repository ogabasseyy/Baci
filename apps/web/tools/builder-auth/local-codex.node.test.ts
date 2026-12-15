import { test } from 'node:test';
import { exerciseBroker } from './server.test-support.ts';

test(
  'local Codex uses a separate fixed callback, owner consent and rotating pilot grants',
  { timeout: 90000 },
  () => exerciseBroker(true, true)
);
