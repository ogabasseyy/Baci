import { describe, expect, it } from 'vitest';
import { isValidUuid } from './uuid';

describe('isValidUuid', () => {
  it('accepts lowercase and uppercase canonical UUID strings', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('550E8400-E29B-41D4-A716-446655440000')).toBe(true);
  });

  it('rejects empty, padded, malformed, and synthetic identifiers', () => {
    expect(isValidUuid('')).toBe(false);
    expect(isValidUuid(' 550e8400-e29b-41d4-a716-446655440000 ')).toBe(false);
    expect(isValidUuid('prod_123')).toBe(false);
    expect(isValidUuid('550e8400-e29b-41d4-a716-44665544000')).toBe(false);
    expect(isValidUuid(null as unknown as string)).toBe(false);
  });
});
