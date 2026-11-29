import { describe, expect, it } from 'vitest';
import { santaTeamRequestNote } from './santa-team-request-note';

describe('santaTeamRequestNote', () => {
  it('names the product, the offer and the usual price', () => {
    const note = santaTeamRequestNote({
      productName: 'Demo Phone X',
      offeredPrice: 70000,
      catalogPrice: 100000,
      currency: 'NGN',
    });
    expect(note).toBe(
      'a Santa wish needs your decision: the customer wishes for Demo Phone X at ₦70,000 (usual price ₦100,000). Reply here to grant or decline it'
    );
  });

  it('formats another currency without assuming naira', () => {
    expect(
      santaTeamRequestNote({
        productName: 'Demo Phone X',
        offeredPrice: 70.5,
        catalogPrice: 100,
        currency: 'USD',
      })
    ).toContain('US$70.5');
  });
});
