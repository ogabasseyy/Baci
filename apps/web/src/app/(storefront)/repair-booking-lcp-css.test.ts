import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { REPAIR_BOOKING_LCP_CSS } from './repair-booking-lcp-css';

describe('REPAIR_BOOKING_LCP_CSS', () => {
  it('strips comments and keeps valid repair booking LCP fold and heading rules', () => {
    expect(REPAIR_BOOKING_LCP_CSS).not.toContain('/*');
    expect(REPAIR_BOOKING_LCP_CSS).not.toContain('\n');
    expect(REPAIR_BOOKING_LCP_CSS).toContain('[data-repair-booking-lcp-fold]');
    expect(REPAIR_BOOKING_LCP_CSS).toContain('[data-cwv-lcp-copy="repair"]');
    expect(REPAIR_BOOKING_LCP_CSS).toContain('font-size: 2.25rem !important;');
    expect(() => postcss.parse(REPAIR_BOOKING_LCP_CSS)).not.toThrow();
  });
});
