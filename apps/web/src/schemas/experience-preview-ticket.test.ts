import { expect, it } from 'vitest';
import {
  previewGrantRow,
  previewTicketClaims,
} from './experience-preview-ticket';

it('rejects missing grants and extra credentials', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  expect(
    previewGrantRow.safeParse({
      experience_jobs: { connection_id: null, grant_version: null },
    }).success
  ).toBe(false);
  const claims = {
    connectionId: id,
    actorUserId: id,
    grantVersion: 1,
    expiresAt: 1000,
    nonce: id,
  };
  expect(previewTicketClaims.safeParse(claims).success).toBe(true);
  expect(
    previewTicketClaims.safeParse({ ...claims, token: 'untrusted' }).success
  ).toBe(false);
});
