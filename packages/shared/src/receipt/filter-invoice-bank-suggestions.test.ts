import { describe, expect, it } from 'vitest';
import { filterInvoiceBankSuggestions } from './filter-invoice-bank-suggestions';

describe('filterInvoiceBankSuggestions', () => {
  it('returns empty array for empty query or non-positive limit', () => {
    expect(filterInvoiceBankSuggestions('')).toEqual([]);
    expect(filterInvoiceBankSuggestions('   ')).toEqual([]);
    expect(filterInvoiceBankSuggestions('access', 0)).toEqual([]);
  });

  it('matches banks by name prefix and common alias', () => {
    expect(filterInvoiceBankSuggestions('gtb')).toEqual([
      'Guaranty Trust Bank Limited',
    ]);
    expect(filterInvoiceBankSuggestions('uba')).toEqual([
      'United Bank for Africa Plc',
    ]);
    expect(filterInvoiceBankSuggestions('access')).toEqual([
      'Access Bank Limited',
    ]);
  });

  it('hides suggestions once the exact bank name is entered', () => {
    expect(filterInvoiceBankSuggestions('Access Bank Limited')).toEqual([]);
  });

  it('returns empty array for custom non-bank companies so free-text stays unobstructed', () => {
    expect(filterInvoiceBankSuggestions('Acme Leasing Ltd')).toEqual([]);
  });
});
