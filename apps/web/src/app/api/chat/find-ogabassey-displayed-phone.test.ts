import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { expect, it } from 'vitest';
import { findOgabasseyDisplayedPhone } from './find-ogabassey-displayed-phone';

it('uses product card positions after a courtesy exchange', () => {
  expect(
    findOgabasseyDisplayedPhone(
      [
        {
          role: 'assistant',
          content: appendStorefrontChatCardContext('Two options', [
            [
              { id: '1', name: 'iPhone 11' },
              { id: '2', name: 'Galaxy S22 Ultra' },
            ],
          ]),
        },
        { role: 'user', content: 'thanks' },
        { role: 'assistant', content: 'You’re welcome.' },
        { role: 'user', content: 'How much is the second one?' },
      ],
      1,
      (text) => text === 'thanks'
    )
  ).toEqual({
    model: 'galaxy s22 ultra',
    name: 'Galaxy S22 Ultra',
  });
});

it('uses a manual focus without changing positional references', () => {
  const cards = [
    { id: 'a', name: 'iPhone 11' },
    { id: 'b', name: 'iPhone 12', focused: true },
  ];
  const messages = [
    {
      role: 'assistant' as const,
      content: appendStorefrontChatCardContext('Phones', [cards]),
    },
    { role: 'user' as const, content: 'Is it available?' },
  ];
  expect(
    findOgabasseyDisplayedPhone(messages, undefined, () => false)
  ).toMatchObject({ name: 'iPhone 12' });
  expect(findOgabasseyDisplayedPhone(messages, 0, () => false)).toMatchObject({
    name: 'iPhone 11',
  });
});
