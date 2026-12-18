import { describe, expect, it } from 'vitest';
import { formatReceiptBilledToName } from './format-receipt-billed-to-name';

describe('formatReceiptBilledToName', () => {
  it('formats "{Company Name} for {Customer Name}" when both are provided', () => {
    expect(formatReceiptBilledToName('Ada Okafor', 'Access Bank Limited')).toBe(
      'Access Bank Limited for Ada Okafor'
    );
  });

  it('falls back to customer name when billing company is empty', () => {
    expect(formatReceiptBilledToName('Ada Okafor', '   ')).toBe('Ada Okafor');
    expect(formatReceiptBilledToName('Ada Okafor', null)).toBe('Ada Okafor');
  });

  it('avoids duplicating identical company and customer names', () => {
    expect(
      formatReceiptBilledToName('Access Bank Limited', 'access bank limited')
    ).toBe('access bank limited');
  });

  it('falls back to billing company when customer name is blank', () => {
    expect(formatReceiptBilledToName('', 'Zenith Bank Plc')).toBe(
      'Zenith Bank Plc'
    );
  });
});
