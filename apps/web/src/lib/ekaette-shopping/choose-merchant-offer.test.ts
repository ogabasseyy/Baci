import { expect, it } from 'vitest';
import { chooseMerchantOffer } from './choose-merchant-offer';

it('makes independent decisions from each merchant’s eligible offers, without shared state', () => {
  const a = [
    { index: 0, price: 400, tier: 128 },
    { index: 1, price: 250, tier: 64 },
    { index: 1, price: 320, tier: 128 },
  ];
  const b = [
    { index: 0, price: 30, tier: 128 },
    { index: 1, price: 45, tier: 128 },
  ];
  expect(chooseMerchantOffer(a, 128, null)?.best).toBe(a[2]);
  expect(chooseMerchantOffer(b, 128, null)?.best).toBe(b[0]);
  expect(chooseMerchantOffer(a, 128, 0)?.best).toBe(a[0]);
  expect(chooseMerchantOffer([b[1]], 128, 0)?.best).toBe(b[1]);
  expect(chooseMerchantOffer([], 128, null)).toBeNull();
});
it('uses the workload floor before a feature preference and ignores invalid prices', () => {
  const offers = [
    { index: 0, price: 1, tier: 64 },
    { index: 1, price: 4, tier: 256 },
    { index: 0, price: Number.NaN, tier: 256 },
  ];
  expect(chooseMerchantOffer(offers, 128, 0)?.best).toBe(offers[1]);
  expect(chooseMerchantOffer(offers, 512, null)?.best).toBe(offers[1]);
});
it('honours a minimum-spend goal even if the model favours a premium option', () => {
  const offers = [
    { index: 0, price: 100, tier: 128 },
    { index: 1, price: 60, tier: 64 },
  ];
  expect(chooseMerchantOffer(offers, 0, 0, undefined, true)?.best).toBe(
    offers[1]
  );
});
it('binds the rationale to the verified pair and rejects unlisted tiers', () => {
  const offers = [
    { index: 0, price: 100, tier: 128 },
    { index: 0, price: 120, tier: 256 },
    { index: 1, price: 150, tier: 128 },
  ];
  const exact = chooseMerchantOffer(offers, 128, 0, [256, 128]);
  expect(exact?.best).toBe(offers[1]);
  expect(exact?.peer).toBe(offers[2]);
  expect(exact?.matched).toBe(true);
  expect(chooseMerchantOffer(offers, 128, 0, [512, 128])?.matched).toBe(false);
  expect(chooseMerchantOffer(offers, 128, 0, [256, 999])?.matched).toBe(false);
});
it('lets a verified comparison outweigh an inferred capacity preference', () => {
  const offers = [
    { index: 0, tier: 128, price: 400 },
    { index: 1, tier: 256, price: 340 },
  ];
  expect(chooseMerchantOffer(offers, 256, 0, [128, 256])?.best).toBe(offers[0]);
});
it('binds a single eligible offer only if the missing side is explicit and verified', () => {
  const left = { index: 0, tier: 128, price: 320 };
  const right = { index: 1, tier: 256, price: 420 };
  expect(chooseMerchantOffer([left], 128, 0, [128, null])).toMatchObject({
    best: left,
    matched: true,
    peer: undefined,
  });
  expect(chooseMerchantOffer([right], 128, 1, [null, 256])?.matched).toBe(true);
  expect(chooseMerchantOffer([left], 128, 0, [128])?.matched).toBe(false);
  expect(chooseMerchantOffer([left], 128, 0, [128, 256])?.matched).toBe(false);
  expect(chooseMerchantOffer([left, right], 128, 0, [128, null])?.matched).toBe(
    false
  );
  expect(chooseMerchantOffer([left], 128, 0, [256, null])?.matched).toBe(false);
});
it('uses the assessed pair when the model sees no feature winner, unless the shopper prioritised minimum spend', () => {
  const offers = [
    { index: 0, price: 270, tier: 64 },
    { index: 0, price: 320, tier: 128 },
    { index: 1, price: 399, tier: 128 },
  ];
  expect(chooseMerchantOffer(offers, 0, null, [128, 128])).toMatchObject({
    best: offers[1],
    peer: offers[2],
    matched: true,
  });
  expect(chooseMerchantOffer(offers, 0, null, [128, 128], true)).toMatchObject({
    best: offers[0],
    matched: false,
  });
  expect(chooseMerchantOffer(offers, 0, null, [512, 128])?.matched).toBe(false);
});
