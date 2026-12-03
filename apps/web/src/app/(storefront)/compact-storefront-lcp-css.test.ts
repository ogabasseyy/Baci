import { describe, expect, it } from 'vitest';
import { compactStorefrontLcpCss } from './compact-storefront-lcp-css';

describe('compactStorefrontLcpCss', () => {
  it('strips block comments and collapses redundant whitespace', () => {
    const input = `
      /* Header comment */
      .demo {
        color: var(--store-background-text, #111827);
        margin: 0;
      }

      @media ( min-width: 768px ) {
        .demo {
          font-size: 1.5rem !important;
        }
      }
    `;

    expect(compactStorefrontLcpCss(input)).toBe(
      '.demo { color: var(--store-background-text, #111827);margin: 0; }@media (min-width: 768px) { .demo { font-size: 1.5rem !important; }}'
    );
  });

  it('handles empty or comment-only strings cleanly', () => {
    expect(compactStorefrontLcpCss('/* only comment */\n  ')).toBe('');
  });

  it('preserves quoted /* sequences, font-family/calc spacing, and idempotency', () => {
    const input = `
      /* Author's note with apostrophe */
      .hero {
        font-family: "Inter Fallback", Arial, sans-serif;
        min-height: calc( 100svh - 132px );
      }
      .marker::before {
        content: "/* keep  quoted */";
        background-image: url('/* keep */');
      }
    `;

    const compacted = compactStorefrontLcpCss(input);
    expect(compacted).toBe(
      `.hero { font-family: "Inter Fallback", Arial, sans-serif;min-height: calc(100svh - 132px); }.marker::before { content: "/* keep  quoted */";background-image: url('/* keep */'); }`
    );
    expect(compactStorefrontLcpCss(compacted)).toBe(compacted);
  });
});
