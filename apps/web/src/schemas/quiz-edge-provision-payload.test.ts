import { expect, it } from 'vitest';
import { validPayload } from '@/lib/quiz/quiz-edge-provision.test-fixtures';
import { quizEdgeProvisionPayloadSchema } from './quiz-edge-provision-payload';

it('accepts the legacy config, but rejects malformed optional pins and invalid dates', () => {
  expect(quizEdgeProvisionPayloadSchema.safeParse(validPayload).success).toBe(
    true
  );
  expect(
    quizEdgeProvisionPayloadSchema.safeParse({
      ...validPayload,
      immediateLaunchToken: 'invalid-token',
    }).success
  ).toBe(false);
  expect(
    quizEdgeProvisionPayloadSchema.safeParse({
      ...validPayload,
      config: { ...validPayload.config, startsAtMs: 9e15 },
    }).success
  ).toBe(false);
});
