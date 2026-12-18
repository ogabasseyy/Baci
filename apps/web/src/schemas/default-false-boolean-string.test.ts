import { describe, expect, it } from 'vitest';
import { defaultFalseBooleanStringSchema } from '@/schemas/default-false-boolean-string';

describe('defaultFalseBooleanStringSchema', () => {
  it('defaults undefined, empty, and whitespace-only strings to false', () => {
    expect(defaultFalseBooleanStringSchema.parse(undefined)).toBe(false);
    expect(defaultFalseBooleanStringSchema.parse('')).toBe(false);
    expect(defaultFalseBooleanStringSchema.parse('   ')).toBe(false);
    expect(defaultFalseBooleanStringSchema.parse('\t\n')).toBe(false);
  });

  it('parses normalized truthy and falsy boolean strings', () => {
    expect(defaultFalseBooleanStringSchema.parse('true')).toBe(true);
    expect(defaultFalseBooleanStringSchema.parse(' 1 ')).toBe(true);
    expect(defaultFalseBooleanStringSchema.parse('YES')).toBe(true);
    expect(defaultFalseBooleanStringSchema.parse('false')).toBe(false);
    expect(defaultFalseBooleanStringSchema.parse('0')).toBe(false);
    expect(defaultFalseBooleanStringSchema.parse('No')).toBe(false);
  });

  it('rejects non-empty invalid strings and non-boolean values', () => {
    expect(defaultFalseBooleanStringSchema.safeParse('banana').success).toBe(
      false
    );
    expect(defaultFalseBooleanStringSchema.safeParse('maybe').success).toBe(
      false
    );
    expect(defaultFalseBooleanStringSchema.safeParse(123).success).toBe(false);
  });
});
