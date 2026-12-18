import { describe, expect, it } from 'vitest';
import { extractAllCssResourceUrls } from './css-resource-urls';

describe('css-resource-urls', () => {
  it('extracts url(), src(), and image-set() resource references while ignoring empty CSS and type() metadata', () => {
    expect(extractAllCssResourceUrls('')).toEqual([]);
    const urls = extractAllCssResourceUrls(
      '.a { background: image-set("/assets/a" 1x type("image/avif"), url("/assets/b") 2x); src: src("/assets/c"); mask: url(#clip); }'
    );
    expect(urls).toContain('/assets/a');
    expect(urls).toContain('/assets/b');
    expect(urls).toContain('/assets/c');
    expect(urls).toContain('#clip');
    expect(urls).not.toContain('image/avif');
  });
});
