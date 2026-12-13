import { SANTA_MAX_OFFERS } from '@baci/shared/lib/santa-wish-offer';
import { describe, expect, it } from 'vitest';
import { issuedSantaGrantsSchema } from './issued-santa-grants';

const grant = {
  productId: 'c84ecc47-61ac-4763-a033-0e95e095f43c',
  santaOfferId: '5300c1bf-81bb-4867-b5c1-ecece7a5beb1',
  expiresAt: '2026-12-26T08:00:00+01:00',
};

describe('issuedSantaGrantsSchema', () => {
  it('accepts an empty response and the full grant limit', () => {
    expect(issuedSantaGrantsSchema.parse([])).toEqual([]);
    const grants = Array.from({ length: SANTA_MAX_OFFERS }, () => grant);
    expect(issuedSantaGrantsSchema.parse(grants)).toEqual(grants);
    expect(issuedSantaGrantsSchema.safeParse([...grants, grant]).success).toBe(
      false
    );
  });

  it('accepts the UTC database timestamp and drops unrelated response fields', () => {
    const utc = { ...grant, expiresAt: '2026-12-26T07:00:00.000Z' };
    expect(issuedSantaGrantsSchema.parse([{ ...utc, other: 1 }])).toEqual([
      utc,
    ]);
  });

  it.each(
    [
      grant,
      null,
      [null],
      [{ ...grant, productId: 'invalid' }],
      [{ ...grant, santaOfferId: 'invalid' }],
      [{ ...grant, expiresAt: '2026-12-26T07:00:00' }],
      [{ ...grant, expiresAt: '2026-12-32T07:00:00Z' }],
    ].map((input) => ({ input }))
  )('rejects a malformed RPC response $input', ({ input }) => {
    expect(issuedSantaGrantsSchema.safeParse(input).success).toBe(false);
  });
});
