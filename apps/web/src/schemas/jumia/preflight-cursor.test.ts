import { describe, expect, it } from 'vitest';
import { jumiaPreflightCursorSchema } from './preflight-cursor';

describe('jumiaPreflightCursorSchema', () => {
  it('returns the unmodified text at the UTF-8 byte limit', () => {
    const token = ` ${'😀'.repeat(511)}é `;
    expect(jumiaPreflightCursorSchema.parse(token)).toBe(token);
  });

  it.each([
    ['whitespace only', '\u00a0 \t'],
    ['an embedded NUL', 'x\0y'],
    ['an unpaired surrogate', '\ud800'],
    ['2049 UTF-8 bytes', `${'é'.repeat(1024)}x`],
  ])('rejects %s', (_, token) => {
    expect(jumiaPreflightCursorSchema.safeParse(token).success).toBe(false);
  });
});
