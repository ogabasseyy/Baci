import { describe, expect, it } from 'vitest';
import { classifyJumiaCreateProductReceipt } from './jumia-create-product-receipt';

const feedId = '1d2e3f40-5678-4abc-9def-0123456789ab';
const receipt = `{"feedId":"${feedId}"}`;
const unknown = { kind: 'unknown' };
const encode = (text: string) => new TextEncoder().encode(text);

function response(body = receipt) {
  return {
    status: 201,
    contentType: 'application/json',
    hasContentRange: false,
    complete: true,
    bytes: encode(body),
  };
}

describe('classifyJumiaCreateProductReceipt', () => {
  it('returns only the provider feed receipt for a complete HTTP 201 JSON response', () => {
    expect(classifyJumiaCreateProductReceipt(response())).toEqual({
      kind: 'receipt',
      feedId,
    });
  });

  it('recognizes a single decoded feedId key and preserves case in the receipt', () => {
    const upper = feedId.toUpperCase();
    expect(
      classifyJumiaCreateProductReceipt({
        ...response(String.raw`{ "feed\u0049d": "${upper}" }`),
        contentType: 'Application/JSON; charset=utf-8',
      })
    ).toEqual({ kind: 'receipt', feedId: upper });
  });

  it.each([
    200, 202, 204, 206, 301, 401, 429, 500,
  ])('does not treat HTTP %i as a receipt or dispatch decision', (status) => {
    expect(
      classifyJumiaCreateProductReceipt({ ...response(), status })
    ).toEqual(unknown);
  });

  it.each([
    ['no response', null],
    ['no media type', { ...response(), contentType: null }],
    ['text/plain', { ...response(), contentType: 'text/plain' }],
    ['JSON prefix', { ...response(), contentType: 'application/jsonp' }],
    ['range', { ...response(), hasContentRange: true }],
    ['unconfirmed completeness', { ...response(), complete: false }],
    ['invalid UTF-8', { ...response(), bytes: Uint8Array.of(0xff) }],
  ] as const)('holds wire metadata with %s', (_, input) => {
    expect(classifyJumiaCreateProductReceipt(input)).toEqual(unknown);
  });

  it.each([
    ['empty body', ''],
    ['truncated JSON', receipt.slice(0, -1)],
    ['missing receipt', '{}'],
    ['array instead of object', `[${receipt}]`],
    ['numeric receipt', '{"feedId":42}'],
    ['blank receipt', '{"feedId":"   "}'],
    ['synthetic legacy receipt', '{"feedId":"FEED-SYNTH-001"}'],
    ['spaced UUID', `{"feedId":" ${feedId}"}`],
    ['UUID ending in escaped newline', String.raw`{"feedId":"${feedId}\n"}`],
    ['nil UUID', '{"feedId":"00000000-0000-0000-0000-000000000000"}'],
    [
      'incorrect UUID variant',
      '{"feedId":"1d2e3f40-5678-4abc-7def-0123456789ab"}',
    ],
    ['duplicate receipt', `{"feedId":"${feedId}","feedId":"${feedId}"}`],
    [
      'escaped duplicate receipt',
      String.raw`{"feed\u0049d":"bad","feedId":"${feedId}"}`,
    ],
    ['extra result properties', `{"feedId":"${feedId}","created":true}`],
    ['second JSON document', `${receipt}${receipt}`],
    ['invalid trailing JSON whitespace', `${receipt}\u2028`],
    ['oversized actual body', receipt.padStart(1025, ' ')],
  ])('holds a receipt body with %s', (_, body) => {
    expect(classifyJumiaCreateProductReceipt(response(body))).toEqual(unknown);
  });
});
