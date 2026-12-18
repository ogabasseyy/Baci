import type { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import { createVerifierTargetMatcher } from './verifier-target';

const ownerId = '24d7508e-b504-4e26-898d-81251e4be677';
const merchantId = 'b7077aba-7954-40c2-8750-5b5d95c68851';
const enrollmentId = '7b5bd415-8823-4d4c-91c4-6ff3eb8132b7';
const enrolledActor = 'e8d6a05c-790b-4c5f-aba8-381873924e66';
const enrolledMerchant = 'b708a6de-848c-4d0f-b4ff-8623439f88bf';

function fixture(enrollment?: string) {
  const query =
    vi.fn<
      (sql: string, parameters: string[]) => Promise<{ rows: unknown[] }>
    >();
  const pool = { query } as unknown as Pick<Pool, 'query'>;
  const match = createVerifierTargetMatcher(pool, {
    ownerId,
    merchantId,
    enrollmentId: enrollment,
  });
  return { match, query };
}

it('admits only the exact original owner and merchant pair without an enrollment lookup', async () => {
  const { match, query } = fixture(enrollmentId);
  await expect(match(ownerId, merchantId)).resolves.toBe(true);
  await expect(match(ownerId, enrolledMerchant)).resolves.toBe(false);
  expect(query).not.toHaveBeenCalled();
});

it('rejects other owners when the verifier has no enrollment configured', async () => {
  const { match, query } = fixture();
  await expect(match(enrolledActor, enrolledMerchant)).resolves.toBe(false);
  expect(query).not.toHaveBeenCalled();
});

it('asks the database to verify the configured enrollment and exact requested actor and merchant together', async () => {
  const { match, query } = fixture(enrollmentId);
  query
    .mockResolvedValueOnce({ rows: [{ admitted: true }] })
    .mockResolvedValueOnce({ rows: [{ admitted: false }] });

  await expect(match(enrolledActor, enrolledMerchant)).resolves.toBe(true);
  await expect(match(enrolledActor, merchantId)).resolves.toBe(false);
  expect(query).toHaveBeenNthCalledWith(
    1,
    'SELECT experience_authorization.verify_builder_pilot_enrollment($1,$2,$3) AS admitted',
    [enrollmentId, enrolledActor, enrolledMerchant]
  );
  expect(query).toHaveBeenNthCalledWith(
    2,
    'SELECT experience_authorization.verify_builder_pilot_enrollment($1,$2,$3) AS admitted',
    [enrollmentId, enrolledActor, merchantId]
  );
});

it.each([
  { reason: 'missing row', rows: [] },
  { reason: 'string true', rows: [{ admitted: 'true' }] },
  { reason: 'boolean false', rows: [{ admitted: false }] },
])('rejects $reason without an explicit database boolean true', async ({
  rows,
}) => {
  const { match, query } = fixture(enrollmentId);
  query.mockResolvedValue({ rows });
  await expect(match(enrolledActor, enrolledMerchant)).resolves.toBe(false);
});

it('propagates an enrollment lookup failure without admitting the request', async () => {
  const { match, query } = fixture(enrollmentId);
  query.mockRejectedValue(new Error('Enrollment database unavailable'));
  await expect(match(enrolledActor, enrolledMerchant)).rejects.toThrow(
    'Enrollment database unavailable'
  );
});

it('requires a completed allocation for the exact self-service actor and store', async () => {
  const query = vi.fn().mockResolvedValue({ rows: [{ admitted: false }] });
  const match = createVerifierTargetMatcher(
    { query } as unknown as Pick<Pool, 'query'>,
    { ownerId, merchantId, enrollmentId, selfService: true }
  );
  expect(await match(enrolledActor, enrolledMerchant)).toBe(false);
  const allocated = query.mock.calls[1]?.[1];
  expect(allocated).toEqual([
    expect.any(String),
    enrolledActor,
    enrolledMerchant,
  ]);
  expect(allocated[0]).not.toBe(enrollmentId);
  query
    .mockResolvedValueOnce({ rows: [{ admitted: false }] })
    .mockResolvedValueOnce({ rows: [{ admitted: true }] });
  expect(await match(enrolledActor, enrolledMerchant)).toBe(true);
  expect(query.mock.calls[3]?.[1]).toEqual(allocated);
});
