import { describe, expect, it } from 'vitest';
import {
  filterInvoiceBankSuggestions,
  formatReceiptBilledToName,
  normalizeBillingCompanyName,
} from './billing-company';

describe('billing-company helpers', () => {
  it('formats "{Company} for {Customer}" when both are provided', () => {
    expect(formatReceiptBilledToName('Ada Okafor', 'Access Bank Limited')).toBe(
      'Access Bank Limited for Ada Okafor'
    );
  });

  it('normalizes extra whitespace in both names', () => {
    expect(
      formatReceiptBilledToName('  Ada   Okafor ', '  Zenith   Bank Plc  ')
    ).toBe('Zenith Bank Plc for Ada Okafor');
  });

  it('falls back to customer name when billing company is empty or null', () => {
    expect(formatReceiptBilledToName('Ada Okafor', null)).toBe('Ada Okafor');
    expect(formatReceiptBilledToName('Ada Okafor', '   ')).toBe('Ada Okafor');
  });

  it('avoids duplicating identical company and customer names', () => {
    expect(
      formatReceiptBilledToName('Access Bank Limited', 'access bank limited')
    ).toBe('access bank limited');
  });

  it('normalizes blank billing company strings to null', () => {
    expect(normalizeBillingCompanyName('   ')).toBeNull();
    expect(normalizeBillingCompanyName(undefined)).toBeNull();
    expect(normalizeBillingCompanyName('  Sterling  Bank  ')).toBe(
      'Sterling Bank'
    );
  });

  it('suggests Nigerian banks by prefix, substring, and common acronyms', () => {
    expect(filterInvoiceBankSuggestions('gtb')).toContain(
      'Guaranty Trust Bank Limited'
    );
    expect(filterInvoiceBankSuggestions('uba')).toContain(
      'United Bank for Africa Plc'
    );
    expect(filterInvoiceBankSuggestions('fcmb')).toContain(
      'First City Monument Bank Limited'
    );
    expect(filterInvoiceBankSuggestions('ster')).toEqual([
      'Sterling Bank Limited',
    ]);
  });

  it('returns empty suggestions for blank queries, exact selections, or custom companies', () => {
    expect(filterInvoiceBankSuggestions('')).toEqual([]);
    expect(filterInvoiceBankSuggestions('   ')).toEqual([]);
    expect(filterInvoiceBankSuggestions('Access Bank Limited')).toEqual([]);
    expect(filterInvoiceBankSuggestions('Acme Logistics Nigeria Ltd')).toEqual(
      []
    );
  });

  it('respects the suggestion limit', () => {
    expect(filterInvoiceBankSuggestions('bank', 3)).toHaveLength(3);
  });
});
