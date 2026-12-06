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
