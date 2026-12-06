import { describe, expect, it } from 'vitest';
import {
  METADATA_ICON_PATTERN,
  ROW4_COMMERCE_SEGMENTS,
} from './waterfall-patterns';

describe('waterfall-patterns', () => {
  it('matches standard metadata icon filenames without reserving unrelated slugs', () => {
    expect(METADATA_ICON_PATTERN.test('/icon.png')).toBe(true);
    expect(METADATA_ICON_PATTERN.test('/apple-touch-icon.png')).toBe(true);
    expect(METADATA_ICON_PATTERN.test('/iconic-phone')).toBe(false);
    expect(ROW4_COMMERCE_SEGMENTS.has('checkout')).toBe(true);
  });
});
