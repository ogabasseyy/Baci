import { describe, expect, it } from 'vitest';
import { getReceiptStyles } from './receipt-styles';

describe('getReceiptStyles print pagination', () => {
  it('avoids fixed 297mm flex heights and overflow:hidden on .ticket so Chromium does not push page 1 onto page 2', () => {
    const css = getReceiptStyles({
      brandPrimary: '#d91c24',
      brandLight: '#fef2f2',
      brandCardBorder: '#fecaca',
      statusConfig: {
        label: 'UNPAID',
        color: '#dc2626',
        bg: '#fef2f2',
        border: '#fecaca',
        watermark: 'rgba(220, 38, 38, 0.08)',
        wmBorder: 'rgba(220, 38, 38, 0.16)',
      },
    });

    expect(css).not.toContain('min-height: 297mm');
    expect(css).not.toMatch(/\.ticket\s*\{[^}]*overflow\s*:\s*hidden/i);
    expect(css).toMatch(/\.header\s*\{[^}]*border-radius:\s*20px 20px 0 0/i);
  });
});
