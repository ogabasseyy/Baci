import { expect, it } from 'vitest';
import { getImportedImageSrc } from './imported-image-src';

it('preserves the build URL for Next image metadata and plain asset imports', () => {
  const src = '/_next/static/media/hero.abcd1234.avif';
  expect(getImportedImageSrc({ src })).toBe(src);
  expect(getImportedImageSrc(src)).toBe(src);
});
