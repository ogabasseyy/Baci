import { describe, expect, it } from 'vitest';
import { negotiationResolveSchema } from './negotiation-resolve';

const negotiationId = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';

describe('negotiationResolveSchema', () => {
  it.each([
    'accepted',
    'rejected',
  ])('accepts %s without a counter amount', (status) => {
    const input = { negotiationId, status };

    expect(negotiationResolveSchema.parse(input)).toEqual(input);
  });

  it.each([
    0.01, 9_999_999_999.99,
  ])('accepts a counter amount of %s', (counterOffer) => {
    const input = { negotiationId, status: 'countered', counterOffer };

    expect(negotiationResolveSchema.parse(input)).toEqual(input);
  });

  it.each([
    undefined,
    0,
    -1,
    0.001,
    10_000_000_000,
    '100',
  ])('rejects an invalid counter amount of %s', (counterOffer) => {
    const result = negotiationResolveSchema.safeParse({
      negotiationId,
      status: 'countered',
      counterOffer,
    });

    expect(result.error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['counterOffer'] }),
      ])
    );
  });

  it.each([
    'accepted',
    'rejected',
  ])('rejects a counter amount with status %s', (status) => {
    const result = negotiationResolveSchema.safeParse({
      negotiationId,
      status,
      counterOffer: 100,
    });

    expect(result.error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['counterOffer'] }),
      ])
    );
  });

  it('requires a negotiation UUID and a supported status', () => {
    const result = negotiationResolveSchema.safeParse({
      negotiationId: 'invalid-id',
      status: 'pending',
    });

    expect(result.error?.issues.map(({ path }) => path)).toEqual([
      ['negotiationId'],
      ['status'],
    ]);
  });
});
