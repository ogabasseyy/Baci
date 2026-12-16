import { describe, expect, it } from 'vitest';
import { STOREFRONT_SCHEMA_CONTEXT } from './storefront-schema-context';

describe('STOREFRONT_SCHEMA_CONTEXT', () => {
  it('uses the https schema.org context URL', () => {
    expect(STOREFRONT_SCHEMA_CONTEXT).toBe('https://schema.org');
  });
});
