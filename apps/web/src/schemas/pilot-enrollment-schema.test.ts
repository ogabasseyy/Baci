import { expect, it } from 'vitest';
import { pilotEnrollmentSchema } from './pilot-enrollment-schema';

const enrollment = {
  enrollmentId: '4b980177-1761-44d3-98eb-1d5b8058355a',
  notBefore: Date.now() - 60_000,
  email: 'merchant@example.test',
  businessName: 'Synthetic Pilot Store',
  requestedSlug: 'synthetic-pilot-store',
};

it('accepts one eligible, lower-case synthetic enrollment', () => {
  expect(pilotEnrollmentSchema.parse(enrollment)).toEqual(enrollment);
});

it.each([
  { email: 'Merchant@example.test' },
  { notBefore: Date.now() + 60_000 },
  { requestedSlug: 'Invalid Slug' },
  { enrollmentId: 'not-a-uuid' },
  { unexpected: true },
])('rejects an invalid enrollment constraint %j', (change) => {
  expect(
    pilotEnrollmentSchema.safeParse({ ...enrollment, ...change }).success
  ).toBe(false);
});
