import { describe, expect, it } from 'vitest';
import {
  santaTeamRequestNote,
  santaTeamRequestPushBody,
} from './santa-team-request-note';

describe('santaTeamRequestNote', () => {
  it('names the product, the offer and the usual price', () => {
    const note = santaTeamRequestNote({
      productName: 'Demo Phone X',
      offeredPrice: 70000,
      catalogPrice: 100000,
      currency: 'NGN',
    });
    expect(note).toBe(
      'a Santa wish needs your decision: the customer wishes for Demo Phone X at ₦70,000 (usual price ₦100,000). Santa could not approve it, and this chat cannot put a custom price in the cart, so a reply alone does not change what they pay. Answer the customer here (for example with a store discount code if you agree)'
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

describe('bugfix: the note told the merchant a reply would grant the price', () => {
  const request = {
    productName: 'Demo Phone X',
    offeredPrice: 70000,
    catalogPrice: 100000,
    currency: 'NGN',
  };

  it('says the chat cannot apply the price instead of promising a grant', () => {
    const note = santaTeamRequestNote(request);
    expect(note).not.toMatch(/to grant/i);
    expect(note).toContain('cannot put a custom price in the cart');
  });

  it('asks the merchant only to answer, in the push too', () => {
    expect(santaTeamRequestPushBody(request)).toBe(
      'Santa wish: Demo Phone X at ₦70,000 (usual ₦100,000). Open the chat to answer the customer.'
    );
  });
});
