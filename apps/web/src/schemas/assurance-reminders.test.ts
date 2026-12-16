// @vitest-environment node

import { describe, expect, it } from 'vitest';
import { manualReminderSchema } from './assurance-reminders';

describe('manualReminderSchema', () => {
  const validUuid = '11111111-1111-4111-8111-111111111111';
  const secondUuid = '22222222-2222-4222-8222-222222222222';

  it('accepts valid activation, inspection, and expiry payloads', () => {
    expect(
      manualReminderSchema.safeParse({
        kind: 'activation',
        orderId: validUuid,
        orderItemId: secondUuid,
      }).success
    ).toBe(true);

    expect(
      manualReminderSchema.safeParse({
        kind: 'inspection',
        policyId: validUuid,
      }).success
    ).toBe(true);

    expect(
      manualReminderSchema.safeParse({
        kind: 'expiry',
        policyId: validUuid,
      }).success
    ).toBe(true);
  });

  it('rejects invalid UUIDs, missing required fields, and unknown kinds', () => {
    expect(
      manualReminderSchema.safeParse({
        kind: 'activation',
        orderId: 'not-a-uuid',
        orderItemId: secondUuid,
      }).success
    ).toBe(false);

    expect(
      manualReminderSchema.safeParse({
        kind: 'activation',
        orderId: validUuid,
      }).success
    ).toBe(false);

    expect(
      manualReminderSchema.safeParse({
        kind: 'inspection',
        policyId: 'bad',
      }).success
    ).toBe(false);

    expect(
      manualReminderSchema.safeParse({
        kind: 'expiry',
      }).success
    ).toBe(false);

    expect(
      manualReminderSchema.safeParse({
        kind: 'unknown',
        policyId: validUuid,
      }).success
    ).toBe(false);
  });
});
