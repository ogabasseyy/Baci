import { createHmac } from 'node:crypto';
import type { z } from 'zod';
import type { quizEdgePassSubjectSchema } from '../../schemas/quiz-edge-check-in';

export function issueQuizPlayerPass(
  subject: z.infer<typeof quizEdgePassSubjectSchema>,
  deviceHash: string,
  fingerprint: string,
  secret: string,
  nowMs = Date.now()
) {
  const { normalizedEmail, ...identity } = subject;
  const mac = (value: string) =>
    createHmac('sha256', secret).update(value).digest('base64url');
  const expiresAtMs = nowMs + 7 * 24 * 60 * 60 * 1000;
  const payload = {
    ...identity,
    deviceHash,
    deviceBinding: mac(`fingerprint:${fingerprint}`),
    emailHash: mac(`email:${subject.eventId}:${normalizedEmail}`),
    issuedAtMs: nowMs,
    expiresAtMs,
  };
  const input = `bqp1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return { pass: `${input}.${mac(input)}`, expiresAtMs };
}
