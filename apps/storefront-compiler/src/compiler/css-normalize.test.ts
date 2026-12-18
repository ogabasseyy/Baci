import { describe, expect, it } from 'vitest';
import { normalizeCssForInspection } from './css-normalize';

describe('css-normalize', () => {
  it('replaces CSS comments outside strings and decodes hex escapes', () => {
    const norm = normalizeCssForInspection(
      '/* comment */ .a { content: "/* kept */ \\75\\72\\6c"; }'
    );
    expect(norm.withoutComments).not.toContain('/* comment */');
    expect(norm.withoutComments).toContain('/* kept */');
    expect(norm.unescaped).toContain('url');
  });
});
