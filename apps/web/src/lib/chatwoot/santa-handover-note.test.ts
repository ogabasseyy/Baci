import { describe, expect, it } from 'vitest';
import {
  santaHandoverNote,
  santaHandoverPushBody,
} from './santa-handover-note';

const full = {
  reason: "Santa's reply mentioned money the store did not check",
  currency: 'NGN',
  productName: 'Demo Phone X',
  shopperOffer: 70000,
  checkedPrice: 98000,
  catalogPrice: 100000,
};

describe('santaHandoverNote', () => {
  it('gives the team the reason, product, offer, prices and no agreement', () => {
    expect(santaHandoverNote(full)).toBe(
      "Santa passed this wish to the team because Santa's reply mentioned money the store did not check. Product: Demo Phone X. Amount the shopper mentioned: ₦70,000. Store-checked Santa price: ₦98,000. Usual price: ₦100,000. Nothing has been agreed, and this chat cannot put a custom price in the cart. Answer the customer here"
    );
  });

  it('leaves out what is not known', () => {
    expect(santaHandoverNote({ reason: 'x', currency: 'NGN' })).not.toMatch(
      /Product|offer|price:/
    );
  });
});

describe('santaHandoverPushBody', () => {
  it('names the wish and says nothing is agreed', () => {
    expect(santaHandoverPushBody(full)).toBe(
      'Santa wish: Demo Phone X, mentioned ₦70,000 (usual ₦100,000). Nothing agreed yet. Open the chat to answer.'
    );
  });

  it('fits a long product name into a short push', () => {
    const body = santaHandoverPushBody({
      ...full,
      productName: 'X'.repeat(200),
    });
    expect(body.length).toBeLessThanOrEqual(170);
  });

  it('works with no product', () => {
    expect(santaHandoverPushBody({ reason: 'x', currency: 'NGN' })).toBe(
      'Santa passed a wish to your team. Nothing agreed yet. Open the chat to answer.'
    );
  });
});
