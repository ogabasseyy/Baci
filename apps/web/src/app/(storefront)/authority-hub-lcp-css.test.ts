import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { AUTHORITY_HUB_LCP_CSS } from './authority-hub-lcp-css';

describe('AUTHORITY_HUB_LCP_CSS', () => {
  it('compacts comments and whitespace while keeping valid authority-hub LCP typography rules', () => {
    expect(AUTHORITY_HUB_LCP_CSS).not.toContain('/*');
    expect(AUTHORITY_HUB_LCP_CSS).not.toContain('\n');
    expect(AUTHORITY_HUB_LCP_CSS).toContain(
      '[data-cwv-lcp-copy="authority-hub"]'
    );
    expect(AUTHORITY_HUB_LCP_CSS).toContain('font-size: 1rem !important;');
    expect(AUTHORITY_HUB_LCP_CSS).toContain('font-size: 1.125rem !important;');
    expect(() => postcss.parse(AUTHORITY_HUB_LCP_CSS)).not.toThrow();
  });
});
