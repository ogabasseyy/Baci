import { expect, it } from 'vitest';
import { getReceiptPrintStyles } from './receipt-print-styles';

it('repeats the header and reserves room for the fixed footer', () => {
  const css = getReceiptPrintStyles('#d91c24');
  expect(css).toContain('display: table-header-group');
  expect(css).toContain('display: table-footer-group');
  expect(css).toMatch(/\.print-page-end\s*\{[^}]*position: fixed/);
  expect(css).toContain('box-shadow: 5px 5px 0 #d91c24');
});

it('prints only the fixed watermark and keeps payment sections together', () => {
  const css = getReceiptPrintStyles('#000000');
  expect(css).toContain('.items-wrapper > .watermark { display: none; }');
  expect(css).toMatch(/\.print-watermark\s*\{[^}]*position: fixed/);
  expect(css).toContain(
    '.section-label:has(+ .bank-grid) { break-after: avoid; }'
  );
});
