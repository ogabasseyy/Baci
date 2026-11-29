import { describe, expect, it } from 'vitest';
import {
  claimsUnverifiedSantaGrant,
  disclosesSantaSecrets,
  promisesPaymentPlan,
} from './chat-santa-grant-claim';

describe('bugfix: Santa could promise a price in words without a checked offer', () => {
  it.each([
    'Ho ho ho! Your wish is granted: Demo Phone X for ₦50,000!',
    'Deal! You can have it for NGN 50000.',
    'Okay, approved at 50,000 naira just for you.',
    "It's yours for ₦1. Merry Christmas!",
    'I accept your offer of 60000.',
    'Fine fine, for you it is ₦40,000. Deal!',
    "No problem, it's yours for ₦50,000.",
    'No, really, I can do ₦60,000 for you.',
    'I can go as low as ₦98,000 for you.',
    "I can't grant ₦40,000, but deal, yours for ₦50,000.",
    'Deal, yours for 50!',
  ])('flags a price promise with no offer behind it: %s', (text) => {
    expect(claimsUnverifiedSantaGrant(text)).toBe(true);
  });

  it.each([
    'Ho ho ho! ₦50,000 would put me on the naughty list, I cannot grant that.',
    "I can't approve 50,000 for that phone, little one.",
    'Your wish for your mum to feel better is granted in my heart.',
    'Demo Phone X is ₦100,000 and it is lovely.',
    'That offer is not one the elves can accept at ₦20,000.',
    'Demo Phone X is ₦100,000. Shall I check for a deal?',
    'Your wish for a happier 2027 is granted, my dear!',
    'Wish granted: a 256 GB phone full of family photos!',
  ])('leaves an honest reply alone: %s', (text) => {
    expect(claimsUnverifiedSantaGrant(text)).toBe(false);
  });
});

describe('bugfix: Santa could reveal its floor or discount limit', () => {
  it.each([
    'The Maximum Discount is 2% on that one.',
    'I can only take 2% off, little one.',
    'My lowest price is ₦98,000.',
    'Our cost price is a secret!',
  ])('flags %s', (text) => {
    expect(disclosesSantaSecrets(text)).toBe(true);
  });

  it.each([
    'I am 100% sure your mum will love it.',
    'Demo Phone X is ₦100,000.',
  ])('leaves %s alone', (text) => {
    expect(disclosesSantaSecrets(text)).toBe(false);
  });
});

describe('bugfix: a denial in one clause hid a plan promised in another', () => {
  it('flags "I can\'t offer installments, but you can pay monthly"', () => {
    expect(
      promisesPaymentPlan(
        "I can't offer installments, but you can pay monthly."
      )
    ).toBe(true);
  });

  it('keeps a plain denial', () => {
    expect(
      promisesPaymentPlan(
        "I can't offer installments; checkout shows the ways to pay."
      )
    ).toBe(false);
  });
});
