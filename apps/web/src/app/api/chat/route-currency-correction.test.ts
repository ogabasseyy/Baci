import { expect, it } from 'vitest';
import { generateText, POST, routeState } from './route.test-support';
import { makeRequest } from './route-requests.test-support';

it.each([
  [
    'iPhone 13',
    'iPhone 13',
    '₦400,000',
    400000 * (1 - Number.EPSILON),
    'under USD 500',
  ],
  [
    'iPhone 13',
    'iPhone 13',
    '1 million',
    1000000 * (1 - Number.EPSILON),
    'under USD 500',
  ],
  [
    'linen dress',
    'linen dress',
    '₦400,000',
    400000 * (1 - Number.EPSILON),
    'under USD 500',
  ],
  [
    'linen dress',
    'linen dress',
    '500 thousand',
    500000 * (1 - Number.EPSILON),
    'under USD 500',
  ],
  [
    'cotton shirts',
    'cotton shirts',
    '₦25,000',
    25000,
    'between 10000 and 20000',
  ],
  [
    'cotton shirts size M',
    'cotton shirts size M',
    '₦25,000',
    25000,
    'between ₦10k and ₦20k',
  ],
  ['cotton shirts', 'cotton shirts', '₦25,000', 25000, 'budget 10k to 20k'],
] as const)('resumes the attested %s lookup after the shopper corrects the spending limit', async (name, query, reply, maxPrice, initialLimit) => {
  routeState.chatProvider = 'gemini';
  const original = {
    role: 'user',
    content: `How much is the ${name} ${initialLimit}?`,
  };
  const response = await POST(makeRequest({ messages: [original] }));
  const prompt = await response.text();
  expect(prompt).toMatch(/budget|limit|NGN/i);
  expect(generateText).not.toHaveBeenCalled();
  const token = response.headers.get('x-baci-shopping-state');
  expect(token).toMatch(/^ek1/);
  const { handleSearchProducts } = await import('@/ai/chat-tool-handlers');
  const correct = (content: string) => {
    const request = makeRequest({
      messages: [
        { ...original, content },
        { role: 'assistant', content: prompt },
        { role: 'user', content: reply },
      ],
    });
    request.headers.set('x-baci-shopping-state', String(token));
    return POST(request);
  };
  await correct('How much is a different item?');
  expect(handleSearchProducts).not.toHaveBeenCalled();
  const answer = await correct(original.content);
  expect(answer.headers.get('x-baci-chat-catalog')).toBe('checked');
  expect(handleSearchProducts).toHaveBeenCalledWith(
    { query, maxPrice },
    expect.objectContaining({ merchantId: routeState.mockTenant?.merchantId }),
    expect.any(AbortSignal),
    'ranked-option-price'
  );
  expect(generateText).not.toHaveBeenCalled();
});
