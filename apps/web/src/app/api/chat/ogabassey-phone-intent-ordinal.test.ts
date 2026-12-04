import { appendStorefrontChatCardContext } from '@baci/shared/storefront';
import { expect, it } from 'vitest';
import { resolvePhoneIntent } from './ogabassey-phone-intent';

const user = (content: string) => ({ role: 'user' as const, content });

it.each([
  false,
  true,
])('preserves both ordinal choices even when only one card was displayed (%s)', (singleCard) => {
  const previous = [user('Compare iPhone 11 128GB and Galaxy S22 Ultra 256GB')];
  const display = {
    role: 'assistant' as const,
    content: appendStorefrontChatCardContext('Available option.', [
      [{ id: 'iphone-11', name: 'iPhone 11' }],
    ]),
  };
  const result = resolvePhoneIntent([
    ...previous,
    ...(singleCard ? [display] : []),
    user('Compare the first and second phones'),
  ]);
  expect(result?.targets).toEqual(['iphone 11', 'galaxy s22 ultra']);
  expect(result?.selectionFor('iphone 11').storage).toEqual([128]);
  expect(result?.selectionFor('galaxy s22 ultra').storage).toEqual([256]);
});
