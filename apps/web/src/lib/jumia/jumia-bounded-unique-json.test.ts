import { expect, it } from 'vitest';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';

it('keeps keys independent across objects and ignores punctuation inside strings', () => {
  expect(
    parseBoundedUniqueJumiaJson(
      String.raw`{"rows":[{"id":"a\"{b}"},{"id":"c\\"}],"n":-1.2e+2,"ok":true,"z":null}`
    )
  ).toEqual({
    body: {
      rows: [{ id: 'a"{b}' }, { id: 'c\\' }],
      n: -120,
      ok: true,
      z: null,
    },
  });
});

it.each([
  '{"id":"same","id":"same"}',
  String.raw`{"rows":[{"id":1,"\u0069d":2}]}`,
  String.raw`{"😀":1,"\ud83d\ude00":2}`,
  '{"__proto__":1,"__proto__":2}',
  '{"id":1,}',
  '{"id":"unterminated}',
  '[true,{"id":1}] false',
  '[{"id":1]]',
])('rejects duplicate decoded keys and malformed JSON: %s', (text) => {
  expect(parseBoundedUniqueJumiaJson(text)).toBeNull();
});

it('retains the 8192-node bound, counting the root but not object keys', () => {
  const atLimit = { rows: Array.from({ length: 8190 }, () => 0) };
  expect(parseBoundedUniqueJumiaJson(JSON.stringify(atLimit))).not.toBeNull();
  expect(
    parseBoundedUniqueJumiaJson(JSON.stringify({ rows: [...atLimit.rows, 0] }))
  ).toBeNull();
});

it('rejects unreasonably nested JSON without recursing', () => {
  expect(
    parseBoundedUniqueJumiaJson(`${'['.repeat(64)}0${']'.repeat(64)}`)
  ).not.toBeNull();
  expect(
    parseBoundedUniqueJumiaJson(`${'['.repeat(65)}0${']'.repeat(65)}`)
  ).toBeNull();
});
