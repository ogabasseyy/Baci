import { expect, it } from 'vitest';
import { readCreatedStockReceipt } from './web-stock-created-receipt';

const endpoint = 'https://vendor-api-staging.jumia.com/feeds/products/stock';
const feedId = '00000000-0000-4000-8000-000000001801';

function receiptResponse(url: string, redirected = false) {
  return new (class extends Response {
    override get url() {
      return url;
    }
    override get redirected() {
      return redirected;
    }
  })(`{ "feedId": "${feedId}" }\n`, {
    status: 201,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

it('returns the exact singleton ID from the fixed origin', async () => {
  const response = receiptResponse(endpoint);
  expect(
    await readCreatedStockReceipt(
      response,
      endpoint,
      new AbortController().signal,
      () => 500
    )
  ).toEqual({ feedId });
});

it.each([
  ['changed response URL', receiptResponse('https://untrusted.invalid/feeds')],
  ['redirected response', receiptResponse(endpoint, true)],
  [
    'overlength',
    new Response(new Uint8Array(1_048_577), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    }),
  ],
])('does not trust a 201 with %s', async (_reason, response) => {
  expect(
    await readCreatedStockReceipt(
      response,
      endpoint,
      new AbortController().signal,
      () => 500
    )
  ).toBeNull();
});
