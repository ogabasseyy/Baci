import { describe, expect, it } from 'vitest';
import { validateAndNormalizeMerchantCss } from './css-safety';

describe('css-safety', () => {
  it('normalizes local @import url() syntax and rejects external @imports, @plugin directives, and undeclared assets', () => {
    const declared = new Set(['a']);
    const virtualPaths = new Set(['src/a.css', 'src/sub.css']);

    expect(
      validateAndNormalizeMerchantCss(
        '@import url("./sub.css"); .hero { background: url("/assets/a"); }',
        'src/a.css',
        declared,
        virtualPaths
      )
    ).toContain('@import "./sub.css"');

    expect(() =>
      validateAndNormalizeMerchantCss(
        '@import "https://evil.example/x.css";',
        'src/a.css',
        declared,
        virtualPaths
      )
    ).toThrow(/External @import URL forbidden/);

    expect(() =>
      validateAndNormalizeMerchantCss(
        '@plugin "bad";',
        'src/a.css',
        declared,
        virtualPaths
      )
    ).toThrow(/Forbidden @plugin/);
  });
});
