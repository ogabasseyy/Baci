import { expect, it } from 'vitest';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';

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

it('leaves other device families to the general catalog', () => {
  expect(matchOgabasseyPhoneModels('MacBook Air and PlayStation 5')).toEqual(
    []
  );
});
