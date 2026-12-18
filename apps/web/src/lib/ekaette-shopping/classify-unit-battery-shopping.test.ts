import { expect, it } from 'vitest';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import { compileShoppingIntent } from './compile-shopping-intent';

const question =
  'How much is the used iPhone 14 Pro Max and what is its battery health?';

it('keeps a catalog lookup for the price of a used phone with a unit battery question', () => {
  const intent = resolvePhoneIntent([{ role: 'user', content: question }]);
  expect(intent?.targets).toEqual(['iphone 14 pro max']);
  expect(intent?.selectionFor('iphone 14 pro max').conditions).toEqual([
    'used',
  ]);
  expect(intent?.topic).toBeUndefined();
});

it('skips manufacturer research for a unit battery measurement', () => {
  const compiled = compileShoppingIntent(
    {
      intent: 'lookup',
      targets: [
        {
          model: 'iphone 14 pro max',
          storage: [],
          colors: [],
          conditions: ['used'],
        },
      ],
      priority: 'battery',
      budget: null,
    },
    'NGN',
    undefined,
    question
  );
  expect(compiled?.targets).toEqual(['iphone 14 pro max']);
  expect(compiled?.topic).toBeUndefined();
});
