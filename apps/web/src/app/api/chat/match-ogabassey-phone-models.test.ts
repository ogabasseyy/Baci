import { expect, it } from 'vitest';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

it.each([
  'Redmi A3x',
  'Xiaomi Redmi A3x',
])('matches the exact Redmi A-series model in %s', (name) => {
  expect(matchOgabasseyPhoneModels(name)).toEqual([
    { model: 'redmi a3x', start: 0, end: name.length },
  ]);
});

it('keeps Smart 9 HD separate from the standard Smart 9 listing', () => {
  const comparison = 'Infinix Smart 9 HD 3GB 64GB vs Infinix Smart 9 3GB 128GB';
  const matches = matchOgabasseyPhoneModels(comparison);
  expect(matches.map(({ model }) => model)).toEqual([
    'infinix smart 9 hd',
    'infinix smart 9',
  ]);
  expect(comparison.slice(matches[0].start, matches[0].end)).toBe(
    'Infinix Smart 9 HD'
  );
});

it.each([
  'Samsung S10e',
  'Galaxy S10e',
  'Samsung Galaxy S10e',
])('preserves the e edition in %s', (model) => {
  expect(matchOgabasseyPhoneModels(model)).toEqual([
    { model: 'galaxy s10e', start: 0, end: model.length },
  ]);
});

it('preserves order and positions of independently matched phone models', () => {
  const text = 'iPhone 11 Pro Max vs Infinix Note40 Pro';
  const matches = matchOgabasseyPhoneModels(text);
  expect(matches.map(({ model }) => model)).toEqual([
    'iphone 11 pro max',
    'infinix note 40 pro',
  ]);
  expect(matches.map(({ start, end }) => text.slice(start, end))).toEqual([
    'iPhone 11 Pro Max',
    'Infinix Note40 Pro',
  ]);
});

it.each([
  ['Samsung A16 5G', 'galaxy a16 5g'],
  ['Samsung Galaxy A16 LTE', 'galaxy a16 lte'],
  ['Galaxy A16 4G LTE', 'galaxy a16 lte'],
  ['Samsung S20 FE 5G', 'galaxy s20 fe 5g'],
  ['Samsung Note 20', 'galaxy note 20'],
  ['Samsung Galaxy Note20 Ultra 5G', 'galaxy note 20 ultra 5g'],
  ['Samsung Z Fold 5', 'galaxy z fold 5'],
  ['Samsung ZFlip5', 'galaxy z flip 5'],
])('preserves the Samsung network edition in %s', (text, model) => {
  expect(matchOgabasseyPhoneModels(text)).toEqual([
    { model, start: 0, end: text.length },
  ]);
});

it.each([
  ['Samsung S24 5G', 'galaxy s24'],
  ['Galaxy S24+ 5G', 'galaxy s24 plus'],
  ['Galaxy S24 Ultra 5G', 'galaxy s24 ultra'],
  ['Samsung S23 5G', 'galaxy s23'],
  ['Samsung S25 5G', 'galaxy s25'],
  ['Galaxy S22+ 5G', 'galaxy s22 plus'],
  ['Galaxy S25 Edge 5G', 'galaxy s25 edge'],
  ['Samsung Galaxy S23 FE 5G', 'galaxy s23 fe'],
  ['Samsung Galaxy S26 Ultra 5G', 'galaxy s26 ultra'],
])('treats 5G as a capability for %s', (text, model) => {
  expect(matchOgabasseyPhoneModels(text)).toEqual([
    { model, start: 0, end: text.length },
  ]);
});

it('leaves other device families to the general catalog', () => {
  expect(matchOgabasseyPhoneModels('MacBook Air and PlayStation 5')).toEqual(
    []
  );
});

it('matches compact Pixel XL identifiers in catalog titles', () => {
  const names = ['Google Pixel 3xl 4GB 128GB', 'Pixel 4XL'];
  expect(
    names.map((name) => matchOgabasseyPhoneModels(name)[0]?.model)
  ).toEqual(['pixel 3 xl', 'pixel 4 xl']);
});

it.each([
  'iPhone 10',
  'iPhone10',
  'iPhone X',
])('resolves %s to the iPhone X model', (name) => {
  expect(matchOgabasseyPhoneModels(name)[0]?.model).toBe('iphone x');
});

it.each([
  'Samsung S20 FE',
  'samsung s20fe 6GB 128GB',
  'Galaxy S20FE',
  'S20FE',
])('preserves the Samsung FE edition for %s', (name) => {
  expect(matchOgabasseyPhoneModels(name)[0]?.model).toBe('galaxy s20 fe');
});

it.each([
  'iPhone 14 ProMax',
  'iPhone14ProMax',
  'iPhone 14 Pro-Max',
])('preserves the Pro Max edition in %s', (name) => {
  expect(matchOgabasseyPhoneModels(name)).toEqual([
    { model: 'iphone 14 pro max', start: 0, end: name.length },
  ]);
});

it.each([
  ['iPhone SE 2022', 'iphone se 2022'],
  ['iPhone SE (3rd generation)', 'iphone se 2022'],
  ['iPhone SE 2nd gen', 'iphone se 2020'],
  ['iPhone SE (1st generation)', 'iphone se 2016'],
  ['iPhone SE 2024', 'iphone se 2024'],
  ['iPhone SE', 'iphone se'],
])('keeps the iPhone SE generation in %s', (text, model) => {
  expect(matchOgabasseyPhoneModels(text)).toEqual([
    { model, start: 0, end: text.length },
  ]);
});

it.each([
  ['iPhone SE 2 128GB', 'iphone se 2020', 11],
  ['iPhone SE 3 128GB', 'iphone se 2022', 11],
  ['iPhone SE 128GB', 'iphone se', 9],
])('separates the SE generation from storage in %s', (text, model, end) => {
  expect(matchOgabasseyPhoneModels(text)).toEqual([{ model, start: 0, end }]);
});

it('recognizes the Infinix Zero Flip without a model number', () => {
  expect(
    matchOgabasseyPhoneModels('How is the camera on Infinix Zero Flip?')[0]
      ?.model
  ).toBe('infinix zero flip');
});
