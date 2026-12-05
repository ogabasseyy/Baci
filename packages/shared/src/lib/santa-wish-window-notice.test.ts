import { describe, expect, it } from 'vitest';
import { parseSantaWishWindowNotice as parsePublicNotice } from './santa-holiday';
import { parseSantaWishWindowNotice } from './santa-wish-window-notice';

describe('Santa wish-window notices', () => {
  const code = 'SANTA_WISHES_NOT_OPEN';
  const fallback =
    'Santa is not taking wishes right now. You can still ask us a question.';
  const opening =
    'Santa starts taking wishes on December 25. You can still ask us a question.';
  const closed = 'Santa is taking a break. You can still ask us a question.';

  it.each([
    [{ code, message: opening }, opening],
    [{ code, message: closed }, closed],
    [{ code, message: ` ${'x'.repeat(200)} ` }, 'x'.repeat(200)],
    [{ code, message: 'x'.repeat(201) }, fallback],
    [{ code }, fallback],
    [{ code, message: '  ' }, fallback],
    [{ code, message: 42 }, fallback],
    [{ code: 'ANOTHER_ERROR', message: 'Unrelated conflict' }, null],
    [{ message: 'No error code' }, null],
    [null, null],
  ])('parses a notice from %j', (body, notice) => {
    expect(parseSantaWishWindowNotice(body)).toBe(notice);
  });

  it('remains available through the public Santa holiday module', () => {
    expect(parsePublicNotice({ code })).toBe(fallback);
  });
});
