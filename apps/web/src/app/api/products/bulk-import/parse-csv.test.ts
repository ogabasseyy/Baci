import { describe, expect, it } from 'vitest';
import { parseBulkImportCSV } from './parse-csv';

describe('parseBulkImportCSV', () => {
  it('returns an empty array when CSV has only headers', () => {
    expect(parseBulkImportCSV('name,price')).toEqual([]);
  });

  it('parses quoted fields containing commas', () => {
    const rows = parseBulkImportCSV(
      'name,description,price\n"Phone, Pro","Fast, sleek",50000'
    );
    expect(rows).toEqual([
      { name: 'Phone, Pro', description: 'Fast, sleek', price: '50000' },
    ]);
  });
});
